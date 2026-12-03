-- =====================================================================
-- AMIR FAST FOOD: Durable Integration Outbox (PostgreSQL / Supabase)
-- Ensures order, payment, refund, feedback, and escalation events are
-- durably persisted even when local Docker automation (n8n / Chatwoot /
-- WAHA) is offline. Safe and idempotent.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.integration_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_integration_events_pending_created
  ON public.integration_events (status, created_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_integration_events_aggregate
  ON public.integration_events (aggregate_id, created_at DESC);

ALTER TABLE public.integration_events ENABLE ROW LEVEL SECURITY;

-- Lock down all direct anon/authenticated access; only server service_role reads/writes outbox events.
DROP POLICY IF EXISTS "No public access integration_events" ON public.integration_events;
