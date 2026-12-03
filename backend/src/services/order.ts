import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { getSupabaseServer } from '../lib/supabase.js';
import { UserFacingError, toSafeError, GENERIC_ERROR } from '../lib/errors.js';
import { calculateDeliveryFee, calculateDistanceKm } from '../lib/pricing.js';
import { isValidTransition, OrderStatus, ORDER_STATUSES } from '../lib/orderStatus.js';
import { getClosedShopMessage, getShopStatus, MAX_ORDERS_PER_DEVICE_PER_DAY } from '../lib/shop.js';
import { normalizeName, normalizePhone, normalizeAddress, normalizeTid, validateTid } from '../lib/orderValidation.js';
import { sanitizeAdminSearchTerm, findOrderIdsByHexFragment, buildSafeOrderOrClause } from '../lib/adminSearch.js';
import { getClientIp, isAdminViewerRequest, timingSafeCompare } from '../middleware/auth.js';
import { checkRateLimit } from './rateLimit.js';
import { forwardGeocode } from './location.js';
import { getConfiguredShopHours, resolveEffectiveNow } from './shopSettings.js';
import { sendOrderPush, sendAdminOrderPush } from './push.js';
import { sendOrderReceiptEmail } from './email.js';
import { recordOutboxEvent } from './outbox.js';
import {
  consumeDeviceDailyOrder,
  releaseDeviceDailyOrder,
  resolveDeviceQuotaContext,
  type DeviceOrderQuotaHandle,
} from './deviceLimit.js';

function verifyTokenHash(rawToken: string | undefined, storedHash: string | null | undefined): boolean {
  if (!rawToken || !storedHash || typeof rawToken !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  try {
    const computed = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
    return timingSafeCompare(computed, storedHash.trim());
  } catch {
    return false;
  }
}

export interface CreateOrderPayload {
  website?: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  deliveryAddress: string;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  paymentMethod: 'cod' | 'online_transfer';
  paymentTrxId?: string;
  idempotencyKey?: string;
  expectedSubtotal?: number;
  turnstileToken?: string;
  items: {
    menu_item_id: string;
    quantity: number;
    price: number;
    variants: { name: string; price: number }[];
    name?: string;
  }[];
  subtotal: number;
}

export async function createOrderService(
  payload: CreateOrderPayload,
  req?: Request,
  res?: Response
): Promise<{
  success: boolean;
  orderId?: string;
  cancellationToken?: string;
  trackingToken?: string;
  code?: string;
  currentSubtotal?: number;
  error?: string;
}> {
  let deviceQuotaHandle: DeviceOrderQuotaHandle | null = null;
  try {
    const ip = getClientIp(req);
    const checkNow = resolveEffectiveNow();
    const configuredHours = await getConfiguredShopHours();
    const shopStatus = getShopStatus(checkNow, configuredHours);
    if (!shopStatus.open) {
      throw new UserFacingError(getClosedShopMessage(shopStatus), 'shop_closed');
    }

    if (payload.website) {
      return { success: true, orderId: '00000000-0000-0000-0000-000000000000' };
    }

    const supabase = getSupabaseServer();

    if (!payload.items || !Array.isArray(payload.items) || payload.items.length === 0) {
      throw new UserFacingError('Cart is empty.', 'validation');
    }
    if (payload.items.length > 30) {
      throw new UserFacingError('Too many items in one order.', 'validation');
    }

    const nameStr = normalizeName(payload.customerName || '');
    if (nameStr.length < 2 || nameStr.length > 60) {
      throw new UserFacingError('Invalid name.', 'validation');
    }

    const phoneNormal = normalizePhone(payload.customerPhone || '');
    if (!/^(?:\+923|923|03)\d{9}$/.test(phoneNormal)) {
      throw new UserFacingError('Invalid phone number. Must be a valid Pakistani mobile number.', 'validation');
    }

    const addrStr = normalizeAddress(payload.deliveryAddress || '');
    if (addrStr.length < 10 || addrStr.length > 300) {
      throw new UserFacingError('Delivery address must be between 10 and 300 characters.', 'validation');
    }

    const addrHash = crypto.createHash('sha256').update(addrStr.toLowerCase()).digest('hex').slice(0, 24);
    const [phoneAllowed, ipAllowed, addrAllowed] = await Promise.all([
      checkRateLimit(phoneNormal, 'order_phone', 60, 600000),
      checkRateLimit(ip, 'order_ip', 150, 600000),
      checkRateLimit(addrHash, 'order_addr', 60, 600000),
    ]);
    if (!phoneAllowed) throw new UserFacingError('Too many orders from this phone number. Please try again later.', 'rate_limited');
    if (!ipAllowed) throw new UserFacingError('Too many orders from this network. Please try again in a few minutes.', 'rate_limited');
    if (!addrAllowed) throw new UserFacingError('Too many orders for this address. Please try again later.', 'rate_limited');

    if (payload.paymentMethod !== 'cod' && payload.paymentMethod !== 'online_transfer') {
      throw new UserFacingError('Invalid payment method.', 'validation');
    }

    let normalizedTrx = '';
    const trimmedIdemp = payload.idempotencyKey?.trim() || null;
    if (payload.paymentMethod === 'online_transfer') {
      normalizedTrx = normalizeTid(payload.paymentTrxId || '');
      if (!validateTid(normalizedTrx).valid) {
        throw new UserFacingError(
          'Please enter the Transaction ID exactly as shown in your EasyPaisa/JazzCash payment confirmation.',
          'validation'
        );
      }
    }

    const itemIds = payload.items.map(i => i.menu_item_id);
    const menuPromise = supabase.from('menu_items').select('id, name, price, is_available, variants').in('id', itemIds);
    const tidPromise =
      payload.paymentMethod === 'online_transfer'
        ? supabase
            .from('orders')
            .select('id, idempotency_key')
            .eq('payment_method', 'online_transfer')
            .neq('status', 'canceled')
            .ilike('payment_trx_id', normalizedTrx)
            .limit(3)
        : Promise.resolve({ data: null as any });

    const [{ data: menuData, error: menuErr }, { data: existingTrx }] = await Promise.all([menuPromise, tidPromise]);

    if (payload.paymentMethod === 'online_transfer') {
      const hasConflictTid = (existingTrx || []).some((row: any) => !trimmedIdemp || row.idempotency_key !== trimmedIdemp);
      if (hasConflictTid) {
        throw new UserFacingError(
          'This Transaction ID has already been used for another order. Please check the ID, or call us on 0301 4265785.',
          'tid_duplicate'
        );
      }
    }

    if (menuErr || !menuData) throw new UserFacingError('Failed to verify menu items.');
    const menuMap = new Map(menuData.map((m: any) => [m.id, m]));

    let computedSubtotal = 0;
    const dbItems: any[] = [];
    const itemNames: string[] = [];
    for (const item of payload.items) {
      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new UserFacingError('Invalid quantity.');
      const dbItem: any = menuMap.get(item.menu_item_id);
      if (!dbItem || !dbItem.is_available) throw new UserFacingError('One or more items in your cart are currently unavailable.');

      const dbVariants: { name: string; price: number }[] = Array.isArray(dbItem.variants) ? dbItem.variants : [];
      const chosen: { name: string; price: number }[] = [];
      for (const v of Array.isArray(item.variants) ? item.variants : []) {
        const match = dbVariants.find(dv => dv.name === v?.name);
        if (!match) throw new UserFacingError(`Option "${String(v?.name ?? '').slice(0, 40)}" is no longer available.`);
        chosen.push({ name: match.name, price: Number(match.price) || 0 });
      }
      const unit = Math.round(Number(dbItem.price) + chosen.reduce((s, v) => s + v.price, 0));
      computedSubtotal += unit * qty;
      itemNames.push(String(dbItem.name));
      dbItems.push({
        menu_item_id: item.menu_item_id,
        quantity: qty,
        price: unit,
        variants: chosen,
        unit_price: unit,
        selected_variants: chosen,
      });
    }

    if (
      typeof payload.expectedSubtotal === 'number' &&
      isFinite(payload.expectedSubtotal) &&
      Math.round(payload.expectedSubtotal) !== computedSubtotal
    ) {
      return {
        success: false,
        code: 'price_changed',
        currentSubtotal: computedSubtotal,
        error: `Menu prices were updated while you were checking out. Your new item total is PKR ${computedSubtotal}. Please review your cart before confirming.`,
      };
    }

    let lat = typeof payload.deliveryLat === 'number' ? payload.deliveryLat : null;
    let lng = typeof payload.deliveryLng === 'number' ? payload.deliveryLng : null;

    if (lat === null || lng === null || !isFinite(lat) || !isFinite(lng)) {
      const coords = await forwardGeocode(payload.deliveryAddress);
      if (coords) {
        lat = coords.lat;
        lng = coords.lng;
      } else {
        throw new UserFacingError("We couldn't locate your address. Please tap 'Use my current location' or WhatsApp us on 0301 4265785.");
      }
    }

    const distanceKm = calculateDistanceKm(lat, lng);
    if (distanceKm > 15) {
      throw new UserFacingError('Sorry, your address is beyond our 15 KM delivery area.');
    }

    const pricing = calculateDeliveryFee(computedSubtotal, distanceKm, payload.paymentMethod);
    const finalDeliveryFee = pricing.totalDeliveryFee;
    const codFee = pricing.codFee;
    const distanceFee = pricing.distanceFee;

    const idempotencyKey = payload.idempotencyKey?.trim() || null;
    const canonicalPayload = {
      items: dbItems.map(i => ({
        id: i.menu_item_id,
        qty: i.quantity,
        unit: i.unit_price,
        variants: [...i.selected_variants].map((v: any) => `${v.name}:${v.price}`).sort(),
      })),
      subtotal: computedSubtotal,
      deliveryFee: finalDeliveryFee,
      paymentMethod: payload.paymentMethod,
      trx: normalizedTrx,
      phone: phoneNormal,
      addr: addrStr.toLowerCase(),
    };
    const requestFingerprint = crypto.createHash('sha256').update(JSON.stringify(canonicalPayload)).digest('hex');

    const tokenSecret = env.adminSessionSecret;
    const supportsDeterministicRecovery = Boolean(tokenSecret && idempotencyKey && idempotencyKey.length >= 16);
    const rawCancellationToken = supportsDeterministicRecovery
      ? crypto.createHmac('sha256', tokenSecret).update(`cancel:${idempotencyKey}:${requestFingerprint}`).digest('hex')
      : crypto.randomBytes(32).toString('hex');
    const cancellationTokenHash = crypto.createHash('sha256').update(rawCancellationToken).digest('hex');
    const rawTrackingToken = supportsDeterministicRecovery
      ? crypto.createHmac('sha256', tokenSecret).update(`track:${idempotencyKey}:${requestFingerprint}`).digest('hex')
      : crypto.randomBytes(32).toString('hex');
    const trackingTokenHash = crypto.createHash('sha256').update(rawTrackingToken).digest('hex');

    if (idempotencyKey) {
      const { data: priorOrd } = await supabase
        .from('orders')
        .select('id, tracking_token_hash, cancellation_token_hash, request_fingerprint')
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();

      if (priorOrd) {
        if (!timingSafeCompare(requestFingerprint, String(priorOrd.request_fingerprint || ''))) {
          throw new UserFacingError(
            'Your order details changed since the previous submission attempt. Please review and confirm your order again.',
            'idempotency_conflict'
          );
        }
        if (
          supportsDeterministicRecovery &&
          verifyTokenHash(rawTrackingToken, priorOrd.tracking_token_hash) &&
          verifyTokenHash(rawCancellationToken, priorOrd.cancellation_token_hash)
        ) {
          return {
            success: true,
            orderId: String(priorOrd.id),
            cancellationToken: rawCancellationToken,
            trackingToken: rawTrackingToken,
          };
        }
        return { success: true, orderId: String(priorOrd.id) };
      }
    }

    const quotaCtx = await resolveDeviceQuotaContext(checkNow, req, res);
    const p_email = payload.customerEmail?.trim() || '';
    const paymentReviewStatus = payload.paymentMethod === 'online_transfer' ? 'pending' : 'not_required';

    const orderParams = {
      p_user_id: null,
      p_total: computedSubtotal,
      p_delivery_fee: finalDeliveryFee,
      p_payment_method: payload.paymentMethod,
      p_payment_trx_id: payload.paymentMethod === 'online_transfer' ? normalizedTrx : null,
      p_payment_review_status: paymentReviewStatus,
      p_idempotency_key: idempotencyKey,
      p_request_fingerprint: requestFingerprint,
      p_cancellation_token_hash: cancellationTokenHash,
      p_tracking_token_hash: trackingTokenHash,
      p_cancellation_source: null,
      p_refund_status: 'not_required',
      p_delivery_lat: lat,
      p_delivery_lng: lng,
      p_distance_km: distanceKm,
      p_distance_fee: distanceFee,
      p_cod_fee: codFee,
      p_name: nameStr,
      p_phone: phoneNormal,
      p_email: p_email,
      p_address: addrStr,
      p_items: dbItems,
    };

    let rpcResult: any = null;
    let rpcErr: any = null;

    const v3Attempt = await supabase.rpc('process_order_v3', {
      ...orderParams,
      p_device_key: quotaCtx.deviceKey,
      p_fallback_key: quotaCtx.fallbackKey,
      p_day_pkt: quotaCtx.dayKey,
      p_device_limit: MAX_ORDERS_PER_DEVICE_PER_DAY,
      p_enforce_fallback: quotaCtx.enforceFallbackCap,
      p_quota_expires_at: quotaCtx.expiresAtIso,
    });

    const v3Code = String(v3Attempt.error?.code || '');
    const v3Msg = String(v3Attempt.error?.message || '').toLowerCase();
    const isV3Missing =
      Boolean(v3Attempt.error) && (v3Code === '42883' || v3Code === 'PGRST202' || v3Msg.includes('process_order_v3'));

    if (!isV3Missing) {
      rpcResult = v3Attempt.data;
      rpcErr = v3Attempt.error;
    } else {
      deviceQuotaHandle = await consumeDeviceDailyOrder(checkNow, quotaCtx);
      const v2Attempt = await supabase.rpc('process_order_v2', orderParams);
      rpcResult = v2Attempt.data;
      rpcErr = v2Attempt.error;
    }

    if (rpcErr) {
      console.error('[createOrder] process_order RPC error:', rpcErr);
      const errCode = String(rpcErr.code || '');
      const errMsg = String(rpcErr.message || '').toLowerCase();
      if (errCode === '42883' || errCode === 'PGRST202' || errMsg.includes('process_order_v2')) {
        throw new UserFacingError(
          'Database order migration is required. Please apply the latest process_order migration in Supabase.',
          'db_migration_needed'
        );
      }
      throw new UserFacingError('Failed to process order due to a database error. Please try again.');
    }

    const rpcStatus = (rpcResult as any)?.status;
    if (rpcStatus === 'device_limit_reached') throw new UserFacingError(quotaCtx.limitMessage, 'device_limit_reached');
    if (rpcStatus === 'tid_duplicate') {
      throw new UserFacingError(
        'This Transaction ID has already been used for another order. Please check the ID, or call us on 0301 4265785.',
        'tid_duplicate'
      );
    }
    if (rpcStatus === 'idempotency_conflict') {
      throw new UserFacingError(
        'Your order details changed since the previous submission attempt. Please review and confirm your order again.',
        'idempotency_conflict'
      );
    }
    if (rpcStatus === 'idempotent_hit' && (rpcResult as any)?.order_id) {
      if (deviceQuotaHandle) {
        await releaseDeviceDailyOrder(deviceQuotaHandle).catch(() => {});
        deviceQuotaHandle = null;
      }
      const existingOrderId = String((rpcResult as any).order_id);
      if (supportsDeterministicRecovery) {
        const { data: existingOrd } = await supabase
          .from('orders')
          .select('id, tracking_token_hash, cancellation_token_hash, request_fingerprint')
          .eq('id', existingOrderId)
          .maybeSingle();

        const hashesMatch = Boolean(
          existingOrd &&
            timingSafeCompare(requestFingerprint, String(existingOrd.request_fingerprint || '')) &&
            verifyTokenHash(rawTrackingToken, existingOrd.tracking_token_hash) &&
            verifyTokenHash(rawCancellationToken, existingOrd.cancellation_token_hash)
        );
        if (hashesMatch) {
          return {
            success: true,
            orderId: existingOrderId,
            cancellationToken: rawCancellationToken,
            trackingToken: rawTrackingToken,
          };
        }
      }
      return { success: true, orderId: existingOrderId };
    }
    if (rpcStatus !== 'created' || !(rpcResult as any)?.order_id) {
      throw new UserFacingError(
        (rpcResult as any)?.message || 'Unable to create order cleanly. No partial order was created.',
        'validation'
      );
    }

    const orderId = String((rpcResult as any).order_id);
    const totalPayable = computedSubtotal + finalDeliveryFee;
    const shortCode = orderId.slice(0, 8).toUpperCase();

    // Non-blocking side effects (Push + Gmail REST/Brevo + Durable Outbox)
    const adminSummary = `New order #${shortCode} - PKR ${totalPayable} · ${payload.paymentMethod === 'cod' ? 'COD' : 'ONLINE · verify TID'}`;
    await Promise.race([sendAdminOrderPush(orderId, adminSummary), new Promise(r => setTimeout(r, 4000))]).catch(() => {});

    if (p_email) {
      await Promise.race([
        sendOrderReceiptEmail(
          {
            id: orderId,
            customer_name: nameStr,
            customer_phone: phoneNormal,
            customer_email: p_email,
            delivery_address: addrStr,
            payment_method: payload.paymentMethod,
            delivery_fee: finalDeliveryFee,
            total_amount: totalPayable,
          },
          dbItems.map((i, idx) => ({ ...i, name: itemNames[idx] }))
        ),
        new Promise(r => setTimeout(r, 5000)),
      ]).catch(e => console.warn('Email error:', e));
    }

    void recordOutboxEvent({
      eventType: 'order.created',
      aggregateId: orderId,
      idempotencyKey: `order.created:${orderId}`,
      payload: {
        orderId,
        shortCode,
        customerName: nameStr,
        customerPhone: phoneNormal,
        customerEmail: p_email || null,
        paymentMethod: payload.paymentMethod,
        paymentReviewStatus,
        subtotal: computedSubtotal,
        deliveryFee: finalDeliveryFee,
        totalPayable,
        itemsCount: dbItems.length,
      },
    });

    return {
      success: true,
      orderId,
      cancellationToken: rawCancellationToken,
      trackingToken: rawTrackingToken,
    };
  } catch (err: any) {
    if (deviceQuotaHandle && !(err instanceof UserFacingError && err.code === 'device_limit_reached')) {
      await releaseDeviceDailyOrder(deviceQuotaHandle).catch(() => {});
    }
    const code = err instanceof UserFacingError ? err.code : 'validation';
    return { success: false, code, error: toSafeError(err) };
  }
}

export async function approvePaymentService(orderId: string) {
  const supabase = getSupabaseServer();
  const { data: currentOrder, error: fetchErr } = await supabase
    .from('orders')
    .select('id, payment_method, payment_review_status, payment_verified_at, status, customer_phone')
    .eq('id', orderId)
    .maybeSingle();

  if (fetchErr || !currentOrder) throw new UserFacingError('Order not found.', 'validation');
  if (currentOrder.payment_method !== 'online_transfer') throw new UserFacingError('This is a COD order.', 'validation');
  if (currentOrder.status === 'canceled') throw new UserFacingError('This order has already been canceled.', 'validation');
  if (currentOrder.payment_review_status === 'approved' || currentOrder.payment_verified_at) {
    return { success: true, alreadyApproved: true };
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRow, error: updateErr } = await supabase
    .from('orders')
    .update({ payment_verified_at: nowIso, payment_review_status: 'approved' })
    .eq('id', orderId)
    .eq('payment_method', 'online_transfer')
    .neq('status', 'canceled')
    .in('payment_review_status', ['pending', 'pending_review'])
    .select('id')
    .maybeSingle();

  if (updateErr) throw new UserFacingError('Failed to approve payment.', 'validation');

  if (!updatedRow) {
    const { data: latest } = await supabase
      .from('orders')
      .select('status, payment_review_status, payment_verified_at')
      .eq('id', orderId)
      .maybeSingle();
    if (latest?.payment_review_status === 'approved' || latest?.payment_verified_at) {
      return { success: true, alreadyApproved: true };
    }
    throw new UserFacingError('Order payment status changed concurrently. Please refresh.', 'validation');
  }

  const code = orderId.slice(0, 8).toUpperCase();
  await Promise.race([
    sendOrderPush(orderId, 'received', 'Amir Fast Food', `Payment Verified! Your order #${code} has been approved and accepted by our kitchen.`),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: 'order.payment_approved',
    aggregateId: orderId,
    payload: { orderId, shortCode: code, customerPhone: currentOrder.customer_phone },
  });

  return { success: true };
}

export async function rejectPaymentService(orderId: string, reasonInput: string) {
  const reason = String(reasonInput || '').trim().replace(/<[^>]*>/g, '');
  if (reason.length < 5 || reason.length > 250) {
    throw new UserFacingError('Rejection reason must be between 5 and 250 characters.', 'validation');
  }

  const supabase = getSupabaseServer();
  const { data: currentOrder, error: fetchErr } = await supabase
    .from('orders')
    .select('id, payment_method, payment_review_status, status, customer_phone')
    .eq('id', orderId)
    .maybeSingle();

  if (fetchErr || !currentOrder) throw new UserFacingError('Order not found.', 'validation');
  if (currentOrder.payment_method !== 'online_transfer') throw new UserFacingError('Payment rejection only applies to online transfer orders.', 'validation');
  if (currentOrder.status === 'canceled') throw new UserFacingError('This order is already canceled.', 'validation');
  if (currentOrder.payment_review_status === 'approved') throw new UserFacingError('Cannot reject an already approved payment.', 'validation');

  const nowIso = new Date().toISOString();
  const { data: updatedRow, error: updateErr } = await supabase
    .from('orders')
    .update({
      status: 'canceled',
      payment_review_status: 'rejected',
      cancel_reason: `Payment rejected: ${reason}`,
      canceled_at: nowIso,
      status_changed_at: nowIso,
    })
    .eq('id', orderId)
    .eq('payment_method', 'online_transfer')
    .eq('status', 'received')
    .in('payment_review_status', ['pending', 'pending_review'])
    .select('id')
    .maybeSingle();

  if (updateErr) throw new UserFacingError('Failed to reject payment.', 'validation');
  if (!updatedRow) {
    throw new UserFacingError('Order can no longer be payment-rejected. Please refresh.', 'validation');
  }

  const code = orderId.slice(0, 8).toUpperCase();
  await Promise.race([
    sendOrderPush(
      orderId,
      'canceled',
      'Amir Fast Food',
      `Payment Could Not Be Verified: Order #${code} was canceled (${reason}). Call 0301-4265785 for assistance.`
    ),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: 'order.payment_rejected',
    aggregateId: orderId,
    payload: { orderId, shortCode: code, reason, customerPhone: currentOrder.customer_phone },
  });

  return { success: true };
}

export async function updateOrderStatusService(data: {
  orderId: string;
  status: string;
  expectedFrom: string;
  reason?: string;
  riderName?: string;
  riderPhone?: string;
}) {
  if (!ORDER_STATUSES.includes(data.status as OrderStatus) || !ORDER_STATUSES.includes(data.expectedFrom as OrderStatus)) {
    throw new UserFacingError('Invalid order status.');
  }
  if (!isValidTransition(data.expectedFrom as OrderStatus, data.status as OrderStatus)) {
    throw new UserFacingError(`Invalid transition from ${data.expectedFrom} to ${data.status}.`);
  }

  const supabase = getSupabaseServer();
  if (data.status !== 'canceled' && data.expectedFrom === 'received') {
    const { data: currentOrder, error: fetchErr } = await supabase
      .from('orders')
      .select('id, payment_method, payment_review_status, payment_verified_at')
      .eq('id', data.orderId)
      .maybeSingle();

    if (fetchErr || !currentOrder) {
      throw new UserFacingError('Could not verify order payment status. Please try again.', 'validation');
    }
    if (currentOrder.payment_method === 'online_transfer') {
      const isApproved = currentOrder.payment_review_status === 'approved' || Boolean(currentOrder.payment_verified_at);
      if (!isApproved) throw new UserFacingError('Please verify the payment first.', 'payment_unverified');
    }
  }

  const nowIso = new Date().toISOString();
  const updates: Record<string, any> = { status: data.status, status_changed_at: nowIso };
  let cancelReason = '';
  let riderName = '';

  if (data.status === 'canceled') {
    cancelReason = String(data.reason ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (cancelReason.length < 5 || cancelReason.length > 200) {
      throw new UserFacingError('Cancellation reason must be 5 to 200 characters.', 'validation');
    }
    updates.cancel_reason = cancelReason;
    updates.canceled_at = nowIso;
  }
  if (data.status === 'out_for_delivery') {
    riderName = String(data.riderName ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 40);
    const phone = String(data.riderPhone ?? '').replace(/[\s-]/g, '');
    if (phone && !/^(\+92|0)3\d{9}$/.test(phone)) throw new UserFacingError('Invalid rider phone number.', 'validation');
    if (riderName) updates.rider_name = riderName;
    if (phone) updates.rider_phone = phone;
  }

  const { data: row, error } = await supabase
    .from('orders')
    .update(updates)
    .eq('id', data.orderId)
    .eq('status', data.expectedFrom)
    .select('id, customer_phone')
    .maybeSingle();

  if (error) throw new Error('Database update failed');
  if (!row) throw new UserFacingError('This order was already updated by someone else.');

  const code = data.orderId.slice(0, 8).toUpperCase();
  const bodies: Record<string, string> = {
    preparing: 'Your food is being prepared',
    out_for_delivery: `On the way!${riderName ? ' Rider: ' + riderName : ''}`,
    delivered: 'Delivered. Enjoy your meal!',
    canceled: `Order #${code} was canceled - ${cancelReason}`,
  };
  await Promise.race([
    sendOrderPush(data.orderId, data.status, 'Amir Fast Food', bodies[data.status]),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: 'order.status_changed',
    aggregateId: data.orderId,
    payload: {
      orderId: data.orderId,
      shortCode: code,
      from: data.expectedFrom,
      to: data.status,
      riderName: riderName || null,
      cancelReason: cancelReason || null,
      customerPhone: row.customer_phone,
    },
  });

  return { success: true };
}

export async function getCompletedOrdersService(data: {
  date?: string;
  search?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  const supabase = getSupabaseServer();
  let query = supabase.from('orders').select('*, order_items(*, menu_items(name))', { count: 'exact' });
  const statusFilter = data.status || 'All';
  if (statusFilter === 'Active') query = query.in('status', ['received', 'preparing', 'out_for_delivery']);
  else if (statusFilter === 'Delivered') query = query.eq('status', 'delivered');
  else if (statusFilter === 'Canceled') query = query.eq('status', 'canceled');

  let startIso: string | null = null;
  let endIso: string | null = null;
  if (data.date) {
    startIso = new Date(`${data.date}T04:00:00+05:00`).toISOString();
    endIso = new Date(new Date(`${data.date}T04:00:00+05:00`).getTime() + 86400000).toISOString();
    query = query.gte('created_at', startIso).lt('created_at', endIso);
  }

  const searchStr = sanitizeAdminSearchTerm(data.search, 50);
  let searchOrClause = '';
  if (searchStr) {
    const matchedIds = await findOrderIdsByHexFragment(supabase, searchStr);
    searchOrClause = buildSafeOrderOrClause(['customer_name', 'customer_phone'], searchStr, matchedIds);
    query = query.or(searchOrClause);
  }

  const page = data.page || 1;
  const pageSize = data.pageSize || 25;
  const start = (page - 1) * pageSize;
  const end = start + pageSize - 1;
  query = query.order('created_at', { ascending: false }).range(start, end);

  const cleanRpcSearch = searchStr ? searchStr.replace(/^#+/, '').trim() : '';
  const [{ data: orders, count, error }, rpcSummaryRes] = await Promise.all([
    query,
    supabase.rpc('get_orders_summary_metrics', {
      p_status: statusFilter,
      p_start: startIso,
      p_end: endIso,
      p_search: cleanRpcSearch || null,
    }),
  ]);

  if (error) throw new UserFacingError(GENERIC_ERROR);

  let deliveredCount = 0;
  let deliveredRevenue = 0;
  if (!rpcSummaryRes.error && rpcSummaryRes.data) {
    deliveredCount = Number((rpcSummaryRes.data as any).delivered_count || 0);
    deliveredRevenue = Number((rpcSummaryRes.data as any).delivered_revenue || 0);
  } else if (statusFilter !== 'Active' && statusFilter !== 'Canceled') {
    let aggQuery = supabase.from('orders').select('total_amount, delivery_fee').eq('status', 'delivered');
    if (startIso && endIso) aggQuery = aggQuery.gte('created_at', startIso).lt('created_at', endIso);
    if (searchOrClause) aggQuery = aggQuery.or(searchOrClause);
    const { data: aggRows } = await aggQuery.limit(5000);
    if (Array.isArray(aggRows)) {
      deliveredCount = aggRows.length;
      deliveredRevenue = aggRows.reduce((s, o: any) => s + Number(o.total_amount || 0) + Number(o.delivery_fee || 0), 0);
    }
  }

  return {
    orders,
    totalCount: count || 0,
    summary: { totalCount: count || 0, deliveredCount, deliveredRevenue },
  };
}

const KITCHEN_ORDER_SELECT =
  'id, status, created_at, status_changed_at, customer_name, customer_phone, delivery_address, distance_km, total_amount, delivery_fee, payment_method, payment_trx_id, payment_review_status, payment_verified_at, rider_name, rider_phone, order_items(id, order_id, menu_item_id, quantity, unit_price, selected_variants, menu_items(name))';

export async function getKitchenOrdersService(data: {
  supportsDelta?: boolean;
  knownVersion?: string | null;
  limit?: number;
  offset?: number;
}) {
  const supabase = getSupabaseServer();
  const safeLimit = Math.min(200, Math.max(1, Number(data.limit) || 200));
  const safeOffset = Math.max(0, Number(data.offset) || 0);

  if (data.supportsDelta) {
    const { data: metaRows, error: metaError } = await supabase
      .from('orders')
      .select('id, status, status_changed_at, payment_review_status, payment_verified_at')
      .in('status', ['received', 'preparing', 'out_for_delivery'])
      .order('created_at', { ascending: true })
      .limit(500);
    if (metaError) throw new Error(metaError.message);

    const digestInput = (metaRows || [])
      .map((r: any) => `${r.id}:${r.status}:${r.status_changed_at || ''}:${r.payment_review_status || ''}:${r.payment_verified_at || ''}`)
      .join('|');
    const version = crypto.createHash('sha1').update(digestInput).digest('hex').slice(0, 16);

    if (safeOffset === 0 && data.knownVersion && data.knownVersion === version) {
      return { unchanged: true, version, orders: [], hasMore: false };
    }

    const { data: rows, error } = await supabase
      .from('orders')
      .select(KITCHEN_ORDER_SELECT)
      .in('status', ['received', 'preparing', 'out_for_delivery'])
      .order('created_at', { ascending: true })
      .range(safeOffset, safeOffset + safeLimit);
    if (error) throw new Error(error.message);

    const list = rows || [];
    return { unchanged: false, version, orders: list.slice(0, safeLimit), hasMore: list.length > safeLimit };
  }

  const { data: orders, error } = await supabase
    .from('orders')
    .select(KITCHEN_ORDER_SELECT)
    .in('status', ['received', 'preparing', 'out_for_delivery'])
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) throw new Error(error.message);
  return orders || [];
}

export async function getPublicOrdersService(
  data: { orderIds: string[]; tokens?: Record<string, string>; trackingToken?: string },
  req?: Request
) {
  if (!data.orderIds || data.orderIds.length === 0) return [];
  const validIds = data.orderIds
    .slice(0, 5)
    .filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id));
  if (validIds.length === 0) return [];

  const isAdminViewer = await isAdminViewerRequest(req as Request);
  const supabase = getSupabaseServer();
  let orders: any[] | null = null;

  const { data: fullOrders, error } = await supabase
    .from('orders')
    .select(
      'id, status, created_at, status_changed_at, canceled_at, cancellation_source, cancellation_token_hash, tracking_token_hash, refund_status, refund_proof_path, refund_reviewed_at, refund_paid_at, refund_trx_ref, refund_admin_note, payment_method, payment_review_status, payment_verified_at, payment_trx_id, total_amount, delivery_fee, customer_name, delivery_address, rider_name, rider_phone, cancel_reason, order_items(*, menu_items(name))'
    )
    .in('id', validIds);

  if (
    error &&
    (error.code === '42703' ||
      error.message?.includes('tracking_token_hash') ||
      error.message?.includes('refund_status') ||
      error.message?.includes('cancellation_source') ||
      error.message?.includes('payment_review_status'))
  ) {
    const fallback = await supabase
      .from('orders')
      .select(
        'id, status, created_at, status_changed_at, canceled_at, cancellation_token_hash, payment_method, payment_verified_at, payment_trx_id, total_amount, delivery_fee, customer_name, delivery_address, rider_name, rider_phone, cancel_reason, order_items(*, menu_items(name))'
      )
      .in('id', validIds);
    if (fallback.error) throw new UserFacingError('Unable to load order status due to a server error.');
    orders = fallback.data;
  } else if (error) {
    throw new UserFacingError('Unable to load order status due to a server error.');
  } else {
    orders = fullOrders;
  }

  if (!orders) return [];

  return orders.map(order => {
    const computedReviewStatus =
      order.payment_review_status ||
      (order.payment_method === 'online_transfer'
        ? order.status === 'canceled' && order.cancel_reason?.toLowerCase().includes('payment')
          ? 'rejected'
          : order.payment_verified_at
            ? 'approved'
            : 'pending'
        : 'not_required');

    const providedToken = data.tokens?.[order.id] || (validIds.length === 1 ? data.trackingToken : undefined);
    const isAuthorized = Boolean(
      isAdminViewer ||
        verifyTokenHash(providedToken, order.tracking_token_hash) ||
        verifyTokenHash(providedToken, order.cancellation_token_hash)
    );

    if (!isAuthorized) {
      return {
        id: order.id,
        shortCode: order.id.slice(0, 8).toUpperCase(),
        authorized: false,
        status: order.status as OrderStatus,
        payment_review_status: computedReviewStatus,
        payment_verified_at: order.payment_verified_at || null,
        payment_trx_id_masked: null,
        created_at: order.created_at,
        status_changed_at: order.status_changed_at || order.created_at,
        canceled_at: order.canceled_at,
        cancellation_source: null,
        refund_status: order.refund_status || 'not_required',
        refund_proof_path: null,
        refund_reviewed_at: null,
        refund_paid_at: null,
        refund_trx_ref: null,
        refund_admin_note: null,
        payment_method: order.payment_method,
        subtotal: order.total_amount,
        delivery_fee: order.delivery_fee,
        total: Number(order.total_amount) + Number(order.delivery_fee),
        customer_name: 'Customer',
        delivery_address: null,
        rider_name: null,
        rider_phone: null,
        cancel_reason: null,
        items: [],
      };
    }

    const maskedTid = order.payment_trx_id
      ? order.payment_trx_id.length > 4
        ? `****${order.payment_trx_id.slice(-4)}`
        : '****'
      : null;

    return {
      id: order.id,
      shortCode: order.id.slice(0, 8).toUpperCase(),
      authorized: true,
      status: order.status as OrderStatus,
      payment_review_status: computedReviewStatus,
      payment_verified_at: order.payment_verified_at || null,
      payment_trx_id_masked: maskedTid,
      created_at: order.created_at,
      status_changed_at: order.status_changed_at || order.created_at,
      canceled_at: order.canceled_at,
      cancellation_source: order.cancellation_source || null,
      refund_status: order.refund_status || 'not_required',
      refund_proof_path: order.refund_proof_path || null,
      refund_reviewed_at: order.refund_reviewed_at || null,
      refund_paid_at: order.refund_paid_at || null,
      refund_trx_ref: order.refund_trx_ref || null,
      refund_admin_note: order.refund_admin_note || null,
      payment_method: order.payment_method,
      subtotal: order.total_amount,
      delivery_fee: order.delivery_fee,
      total: Number(order.total_amount) + Number(order.delivery_fee),
      customer_name: order.customer_name?.split(' ')[0] || 'Customer',
      delivery_address: order.delivery_address,
      rider_name: order.rider_name,
      rider_phone: order.rider_phone,
      cancel_reason: order.cancel_reason,
      items: (order.order_items || []).map((i: any) => ({
        name: i.menu_items?.name || 'Item',
        quantity: i.quantity,
        unit_price: i.unit_price,
        variants: i.selected_variants,
      })),
    };
  });
}
