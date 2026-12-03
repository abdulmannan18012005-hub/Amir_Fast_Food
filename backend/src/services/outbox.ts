import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { getSupabaseServer } from '../lib/supabase.js';

export type OutboxEventType =
  | 'order.created'
  | 'order.payment_approved'
  | 'order.payment_rejected'
  | 'order.status_changed'
  | 'order.canceled'
  | 'refund.requested'
  | 'refund.reviewed'
  | 'refund.paid'
  | 'feedback.submitted'
  | 'support.escalated';

export interface OutboxRecordInput {
  eventType: OutboxEventType;
  aggregateId: string;
  idempotencyKey?: string;
  payload: Record<string, any>;
}

function isMissingOutboxTable(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('integration_events');
}

function signWebhookBody(bodyStr: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
}

/**
 * Persists a durable integration event into Supabase `integration_events` so orders,
 * refunds, feedback, and escalations NEVER depend on the user's laptop / local Docker
 * (n8n, Chatwoot, WAHA) being powered on at request time.
 *
 * When N8N_WEBHOOK_URL is configured and reachable, performs a bounded 1.5s best-effort
 * push; if unreachable or offline, the event stays queued (`status = 'pending'`) for replay.
 */
export async function recordOutboxEvent(input: OutboxRecordInput): Promise<{ queued: boolean; id?: string }> {
  const eventKey = input.idempotencyKey || `${input.eventType}:${input.aggregateId}:${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();

  try {
    const supabase = getSupabaseServer();
    const { data, error } = await supabase
      .from('integration_events')
      .upsert(
        {
          event_key: eventKey,
          event_type: input.eventType,
          aggregate_id: input.aggregateId,
          payload: input.payload,
          status: 'pending',
          attempts: 0,
          created_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'event_key', ignoreDuplicates: true }
      )
      .select('id, status')
      .maybeSingle();

    if (error) {
      if (isMissingOutboxTable(error)) {
        // Outbox migration not yet applied in Supabase — skip silently without impacting checkout
        return { queued: false };
      }
      console.warn('[Outbox] Insert warning:', error.message);
      return { queued: false };
    }

    const eventId = data?.id ? String(data.id) : undefined;

    if (env.n8nWebhookUrl && eventId && data?.status === 'pending') {
      void pushEventToN8nBestEffort({
        id: eventId,
        eventKey,
        eventType: input.eventType,
        aggregateId: input.aggregateId,
        payload: input.payload,
        createdAt: nowIso,
      });
    }

    return { queued: Boolean(eventId), id: eventId };
  } catch (err) {
    console.warn('[Outbox] Unexpected error:', err instanceof Error ? err.message : err);
    return { queued: false };
  }
}

async function pushEventToN8nBestEffort(envelope: Record<string, any>): Promise<void> {
  if (!env.n8nWebhookUrl) return;
  try {
    const bodyStr = JSON.stringify(envelope);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (env.n8nWebhookSecret) {
      headers['X-Webhook-Signature'] = `sha256=${signWebhookBody(bodyStr, env.n8nWebhookSecret)}`;
      headers['X-Outbox-Secret'] = env.n8nWebhookSecret;
    }

    const res = await fetch(env.n8nWebhookUrl, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(1800),
    });

    const supabase = getSupabaseServer();
    if (res.ok) {
      await supabase
        .from('integration_events')
        .update({
          status: 'dispatched',
          attempts: 1,
          dispatched_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', envelope.id);
    } else {
      await supabase
        .from('integration_events')
        .update({
          attempts: 1,
          last_error: `HTTP ${res.status}`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', envelope.id);
    }
  } catch (err: any) {
    try {
      const supabase = getSupabaseServer();
      await supabase
        .from('integration_events')
        .update({
          attempts: 1,
          last_error: String(err?.message || 'webhook unreachable').slice(0, 200),
          updated_at: new Date().toISOString(),
        })
        .eq('id', envelope.id);
    } catch {
      /* ignore */
    }
  }
}

export async function listPendingOutboxEvents(limit = 50): Promise<any[]> {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  const supabase = getSupabaseServer();
  const { data, error } = await supabase
    .from('integration_events')
    .select('id, event_key, event_type, aggregate_id, payload, status, attempts, created_at, last_error')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(safeLimit);

  if (error) {
    if (isMissingOutboxTable(error)) return [];
    throw new Error(error.message);
  }
  return data || [];
}

export async function ackOutboxEvent(params: {
  id: string;
  status: 'dispatched' | 'failed';
  errorMessage?: string;
}): Promise<boolean> {
  const supabase = getSupabaseServer();
  const nowIso = new Date().toISOString();
  const patch: Record<string, any> = {
    status: params.status,
    updated_at: nowIso,
    last_error: params.errorMessage ? String(params.errorMessage).slice(0, 300) : null,
  };
  if (params.status === 'dispatched') {
    patch.dispatched_at = nowIso;
  }
  const { data, error } = await supabase
    .from('integration_events')
    .update(patch)
    .eq('id', params.id)
    .select('id')
    .maybeSingle();

  if (error) {
    if (isMissingOutboxTable(error)) return false;
    throw new Error(error.message);
  }
  return Boolean(data?.id);
}
