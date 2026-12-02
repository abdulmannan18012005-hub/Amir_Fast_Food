-- =====================================================================
-- AMIR FAST FOOD: Atomic Single-Transaction Order + Device Quota RPC,
-- Rate-Limit Decrement & Kitchen / History Performance Indexes
-- Forward-Only, Non-Destructive SQL Migration
-- =====================================================================

-- 1. Atomic decrement helper for fallback rate_limits quota release
CREATE OR REPLACE FUNCTION public.rate_limit_decrement(
  p_key TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(p_key, '') = '' THEN
    RETURN;
  END IF;

  UPDATE public.rate_limits
  SET count = GREATEST(0, count - 1),
      updated_at = NOW()
  WHERE key = p_key
    AND expires_at > NOW();
END;
$$;

REVOKE ALL ON FUNCTION public.rate_limit_decrement(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_decrement(TEXT) TO service_role;

-- 2. Harden consume_device_daily_order with deterministic sorted advisory locks
-- Prevents missing-row FOR UPDATE race when fallback fingerprint row does not yet exist.
CREATE OR REPLACE FUNCTION public.consume_device_daily_order(
  p_device_key TEXT,
  p_fallback_key TEXT,
  p_day_pkt DATE,
  p_limit INTEGER DEFAULT 20,
  p_enforce_fallback BOOLEAN DEFAULT FALSE,
  p_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '24 hours')
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fp_count INTEGER := 0;
  v_dev_count INTEGER := 0;
  v_lock_1 TEXT;
  v_lock_2 TEXT;
  v_tmp TEXT;
BEGIN
  -- Acquire deterministic sorted transaction-scoped advisory locks before reading
  v_lock_1 := 'devquota:' || p_day_pkt::TEXT || ':' || COALESCE(p_device_key, '');
  v_lock_2 := CASE
    WHEN COALESCE(p_fallback_key, '') <> '' THEN 'devquota:' || p_day_pkt::TEXT || ':' || p_fallback_key
    ELSE ''
  END;

  IF v_lock_2 <> '' AND v_lock_2 < v_lock_1 THEN
    v_tmp := v_lock_1;
    v_lock_1 := v_lock_2;
    v_lock_2 := v_tmp;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_lock_1));
  IF v_lock_2 <> '' AND v_lock_2 <> v_lock_1 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_2));
  END IF;

  -- Amortized cleanup of expired rows (avoids scanning on every single checkout)
  IF random() < 0.02 THEN
    DELETE FROM public.device_daily_orders WHERE expires_at < NOW() - INTERVAL '2 days';
  END IF;

  IF p_enforce_fallback AND COALESCE(p_fallback_key, '') <> '' THEN
    SELECT COALESCE(order_count, 0) INTO v_fp_count
    FROM public.device_daily_orders
    WHERE device_key = p_fallback_key AND day_pkt = p_day_pkt;

    IF COALESCE(v_fp_count, 0) >= p_limit THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'count', v_fp_count,
        'remaining', 0,
        'reason', 'fallback_limit_reached'
      );
    END IF;
  END IF;

  INSERT INTO public.device_daily_orders (device_key, day_pkt, order_count, expires_at, updated_at)
  VALUES (p_device_key, p_day_pkt, 1, p_expires_at, NOW())
  ON CONFLICT (device_key, day_pkt)
  DO UPDATE SET
    order_count = public.device_daily_orders.order_count + 1,
    expires_at = GREATEST(public.device_daily_orders.expires_at, EXCLUDED.expires_at),
    updated_at = NOW()
  WHERE public.device_daily_orders.order_count < p_limit
  RETURNING order_count INTO v_dev_count;

  IF NOT FOUND THEN
    SELECT order_count INTO v_dev_count
    FROM public.device_daily_orders
    WHERE device_key = p_device_key AND day_pkt = p_day_pkt;

    RETURN jsonb_build_object(
      'allowed', false,
      'count', COALESCE(v_dev_count, p_limit),
      'remaining', 0,
      'reason', 'device_limit_reached'
    );
  END IF;

  IF COALESCE(p_fallback_key, '') <> '' THEN
    INSERT INTO public.device_daily_orders (device_key, day_pkt, order_count, expires_at, updated_at)
    VALUES (p_fallback_key, p_day_pkt, 1, p_expires_at, NOW())
    ON CONFLICT (device_key, day_pkt)
    DO UPDATE SET
      order_count = public.device_daily_orders.order_count + 1,
      expires_at = GREATEST(public.device_daily_orders.expires_at, EXCLUDED.expires_at),
      updated_at = NOW();
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'count', v_dev_count,
    'remaining', GREATEST(0, p_limit - v_dev_count)
  );
END;
$$;

-- 3. Unified Single-Transaction Order Creation + Device Daily Quota RPC (process_order_v3)
-- Runs idempotency check, quota serialization, order insert, order_items insert,
-- and quota increment strictly inside one ACID PostgreSQL transaction.
CREATE OR REPLACE FUNCTION public.process_order_v3(
  p_user_id UUID,
  p_total NUMERIC,
  p_delivery_fee NUMERIC,
  p_payment_method TEXT,
  p_payment_trx_id TEXT,
  p_payment_review_status TEXT,
  p_idempotency_key TEXT,
  p_request_fingerprint TEXT,
  p_cancellation_token_hash TEXT,
  p_tracking_token_hash TEXT,
  p_cancellation_source TEXT,
  p_refund_status TEXT,
  p_delivery_lat DOUBLE PRECISION,
  p_delivery_lng DOUBLE PRECISION,
  p_distance_km DOUBLE PRECISION,
  p_distance_fee NUMERIC,
  p_cod_fee NUMERIC,
  p_name TEXT,
  p_phone TEXT,
  p_email TEXT,
  p_address TEXT,
  p_items JSONB,
  p_device_key TEXT,
  p_fallback_key TEXT,
  p_day_pkt DATE,
  p_device_limit INTEGER DEFAULT 20,
  p_enforce_fallback BOOLEAN DEFAULT FALSE,
  p_quota_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '24 hours')
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id UUID;
  v_existing RECORD;
  v_constraint TEXT;
  v_item JSONB;
  v_fp_count INTEGER := 0;
  v_dev_count INTEGER := 0;
  v_lock_1 TEXT;
  v_lock_2 TEXT;
  v_tmp TEXT;
  v_idem TEXT := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Cart is empty.');
  END IF;

  -- Serialize idempotency key first so concurrent retries settle cleanly without double quota checks
  IF v_idem IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('idem:' || v_idem));

    SELECT id, request_fingerprint
    INTO v_existing
    FROM public.orders
    WHERE idempotency_key = v_idem
    LIMIT 1;

    IF FOUND THEN
      IF v_existing.request_fingerprint IS NOT DISTINCT FROM p_request_fingerprint THEN
        RETURN jsonb_build_object(
          'status', 'idempotent_hit',
          'order_id', v_existing.id
        );
      ELSE
        RETURN jsonb_build_object(
          'status', 'idempotency_conflict'
        );
      END IF;
    END IF;
  END IF;

  -- Acquire sorted transaction-scoped advisory locks for device & fallback quota keys
  v_lock_1 := 'devquota:' || p_day_pkt::TEXT || ':' || COALESCE(p_device_key, '');
  v_lock_2 := CASE
    WHEN COALESCE(p_fallback_key, '') <> '' THEN 'devquota:' || p_day_pkt::TEXT || ':' || p_fallback_key
    ELSE ''
  END;

  IF v_lock_2 <> '' AND v_lock_2 < v_lock_1 THEN
    v_tmp := v_lock_1;
    v_lock_1 := v_lock_2;
    v_lock_2 := v_tmp;
  END IF;

  IF COALESCE(p_device_key, '') <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_1));
  END IF;
  IF v_lock_2 <> '' AND v_lock_2 <> v_lock_1 THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_2));
  END IF;

  -- Read current counts before modifying orders (zero quota side-effect on failure)
  IF p_enforce_fallback AND COALESCE(p_fallback_key, '') <> '' THEN
    SELECT COALESCE(order_count, 0) INTO v_fp_count
    FROM public.device_daily_orders
    WHERE device_key = p_fallback_key AND day_pkt = p_day_pkt;

    IF COALESCE(v_fp_count, 0) >= p_device_limit THEN
      RETURN jsonb_build_object(
        'status', 'device_limit_reached',
        'count', v_fp_count,
        'reason', 'fallback_limit_reached'
      );
    END IF;
  END IF;

  IF COALESCE(p_device_key, '') <> '' THEN
    SELECT COALESCE(order_count, 0) INTO v_dev_count
    FROM public.device_daily_orders
    WHERE device_key = p_device_key AND day_pkt = p_day_pkt;

    IF COALESCE(v_dev_count, 0) >= p_device_limit THEN
      RETURN jsonb_build_object(
        'status', 'device_limit_reached',
        'count', v_dev_count,
        'reason', 'device_limit_reached'
      );
    END IF;
  END IF;

  -- Insert order header + items inside a clean subtransaction so unique violations abort without consuming quota
  BEGIN
    INSERT INTO public.orders (
      user_id,
      total_amount,
      delivery_fee,
      payment_method,
      payment_trx_id,
      payment_review_status,
      idempotency_key,
      request_fingerprint,
      cancellation_token_hash,
      tracking_token_hash,
      cancellation_source,
      refund_status,
      delivery_lat,
      delivery_lng,
      distance_km,
      distance_fee,
      cod_fee,
      status,
      customer_name,
      customer_phone,
      customer_email,
      delivery_address
    )
    VALUES (
      p_user_id,
      p_total,
      p_delivery_fee,
      p_payment_method,
      p_payment_trx_id,
      p_payment_review_status,
      v_idem,
      p_request_fingerprint,
      p_cancellation_token_hash,
      p_tracking_token_hash,
      p_cancellation_source,
      p_refund_status,
      p_delivery_lat,
      p_delivery_lng,
      p_distance_km,
      p_distance_fee,
      p_cod_fee,
      'received',
      p_name,
      p_phone,
      p_email,
      p_address
    )
    RETURNING id INTO v_order_id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      INSERT INTO public.order_items (
        order_id,
        menu_item_id,
        quantity,
        unit_price,
        selected_variants
      )
      VALUES (
        v_order_id,
        (v_item->>'menu_item_id')::UUID,
        (v_item->>'quantity')::INTEGER,
        COALESCE((v_item->>'unit_price')::NUMERIC, (v_item->>'price')::NUMERIC),
        COALESCE(v_item->'selected_variants', v_item->'variants', '[]'::JSONB)
      );
    END LOOP;

  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;

      IF v_constraint = 'orders_unique_active_trx' THEN
        RETURN jsonb_build_object('status', 'tid_duplicate');
      END IF;

      IF v_constraint = 'orders_unique_idempotency_key' AND v_idem IS NOT NULL THEN
        SELECT id, request_fingerprint
        INTO v_existing
        FROM public.orders
        WHERE idempotency_key = v_idem
        LIMIT 1;

        IF FOUND THEN
          IF v_existing.request_fingerprint IS NOT DISTINCT FROM p_request_fingerprint THEN
            RETURN jsonb_build_object(
              'status', 'idempotent_hit',
              'order_id', v_existing.id
            );
          ELSE
            RETURN jsonb_build_object('status', 'idempotency_conflict');
          END IF;
        END IF;
      END IF;

      RETURN jsonb_build_object(
        'status', 'db_error',
        'message', 'Unique constraint violation during order creation'
      );
  END;

  -- Amortized cleanup of expired quota rows
  IF random() < 0.02 THEN
    DELETE FROM public.device_daily_orders WHERE expires_at < NOW() - INTERVAL '2 days';
  END IF;

  -- Increment quota in the exact same committing transaction as the created order
  IF COALESCE(p_device_key, '') <> '' THEN
    INSERT INTO public.device_daily_orders (device_key, day_pkt, order_count, expires_at, updated_at)
    VALUES (p_device_key, p_day_pkt, 1, p_quota_expires_at, NOW())
    ON CONFLICT (device_key, day_pkt)
    DO UPDATE SET
      order_count = public.device_daily_orders.order_count + 1,
      expires_at = GREATEST(public.device_daily_orders.expires_at, EXCLUDED.expires_at),
      updated_at = NOW()
    WHERE public.device_daily_orders.order_count < p_device_limit
    RETURNING order_count INTO v_dev_count;

    IF NOT FOUND THEN
      -- Forces full transaction rollback including the order insert above
      RAISE EXCEPTION 'device_limit_reached';
    END IF;
  END IF;

  IF COALESCE(p_fallback_key, '') <> '' THEN
    INSERT INTO public.device_daily_orders (device_key, day_pkt, order_count, expires_at, updated_at)
    VALUES (p_fallback_key, p_day_pkt, 1, p_quota_expires_at, NOW())
    ON CONFLICT (device_key, day_pkt)
    DO UPDATE SET
      order_count = public.device_daily_orders.order_count + 1,
      expires_at = GREATEST(public.device_daily_orders.expires_at, EXCLUDED.expires_at),
      updated_at = NOW();
  END IF;

  RETURN jsonb_build_object(
    'status', 'created',
    'order_id', v_order_id,
    'device_count', v_dev_count
  );
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM = 'device_limit_reached' THEN
      RETURN jsonb_build_object(
        'status', 'device_limit_reached',
        'count', p_device_limit,
        'reason', 'device_limit_reached'
      );
    END IF;
    RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.process_order_v3(
  UUID, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC, NUMERIC,
  TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, DATE, INTEGER, BOOLEAN, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.process_order_v3(
  UUID, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC, NUMERIC,
  TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, DATE, INTEGER, BOOLEAN, TIMESTAMPTZ
) TO service_role;

-- 4. Performance indexes for Kitchen polling, Order History, Cancellations & line-item joins
CREATE INDEX IF NOT EXISTS idx_orders_kitchen_active
  ON public.orders (created_at ASC)
  WHERE status IN ('received', 'preparing', 'out_for_delivery');

CREATE INDEX IF NOT EXISTS idx_orders_status_created_desc
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_created_desc
  ON public.orders (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_canceled_at_desc
  ON public.orders (canceled_at DESC)
  WHERE status = 'canceled';

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items (order_id);
