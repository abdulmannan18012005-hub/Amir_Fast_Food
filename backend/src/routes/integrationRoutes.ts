import { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { normalizePhone } from '../lib/orderValidation.js';
import { getSupabaseServer } from '../lib/supabase.js';
import { timingSafeCompare } from '../middleware/auth.js';
import { handleChatwootSupportReply } from '../services/chatEngine.js';
import { getSupportConversationHistoryForAI } from '../services/customerSupport.js';
import { ackOutboxEvent, listPendingOutboxEvents } from '../services/outbox.js';

const asyncRoute =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };

function requireIntegrationSecret(req: Request, _res: Response, next: NextFunction): void {
  const configuredSecret = env.outboxSecret || env.chatwootWebhookSecret;
  if (!configuredSecret) {
    return next(
      new UserFacingError(
        'Integration secret (OUTBOX_SECRET / N8N_WEBHOOK_SECRET) is not configured on the server.',
        'unauthorized',
        503
      )
    );
  }
  const providedHeader =
    (typeof req.headers['x-outbox-secret'] === 'string' && req.headers['x-outbox-secret']) ||
    (typeof req.headers.authorization === 'string' && req.headers.authorization.toLowerCase().startsWith('bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');

  if (!providedHeader || !timingSafeCompare(providedHeader.trim(), configuredSecret)) {
    return next(new UserFacingError('Invalid integration secret.', 'unauthorized', 401));
  }
  next();
}

export function createIntegrationRouter(): Router {
  const router = Router();
  router.use(requireIntegrationSecret);

  router.get(
    '/outbox/pending',
    asyncRoute(async (req, res) => {
      const limit = Number(req.query.limit || 50);
      const events = await listPendingOutboxEvents(limit);
      res.json({ success: true, events });
    })
  );

  router.post(
    '/outbox/ack',
    asyncRoute(async (req, res) => {
      const id = String(req.body?.id || '').trim();
      const status = req.body?.status === 'failed' ? 'failed' : 'dispatched';
      if (!id) throw new UserFacingError('Missing outbox event id.', 'validation');
      const ok = await ackOutboxEvent({
        id,
        status,
        errorMessage: req.body?.errorMessage ? String(req.body.errorMessage) : undefined,
      });
      res.json({ success: ok });
    })
  );

  router.post(
    '/chatwoot-reply',
    asyncRoute(async (req, res) => {
      const message = String(req.body?.message || '');
      const customerName = req.body?.customerName ? String(req.body.customerName) : undefined;
      const providedHistory = Array.isArray(req.body?.history) ? req.body.history : [];

      let conversationHistory = providedHistory;
      if (conversationHistory.length === 0 && req.body?.conversationId !== undefined) {
        const fetched = await getSupportConversationHistoryForAI({
          conversationId: req.body?.conversationId,
          accountId: req.body?.accountId,
          excludeMessageId: req.body?.messageId,
          currentMessage: message,
        });
        conversationHistory = fetched.history;
      }

      const result = await handleChatwootSupportReply({
        message,
        conversationHistory,
        customerName,
      });
      res.json({ success: true, ...result });
    })
  );

  /**
   * Bounded safe order lookup for WhatsApp (WAHA) / Chatwoot n8n bots.
   * Requires both order shortCode (or UUID) AND matching customer phone number so private orders cannot be enumerated.
   */
  router.post(
    '/order-lookup',
    asyncRoute(async (req, res) => {
      const orderCodeRaw = String(req.body?.orderCode || '').replace(/^#/, '').trim().toLowerCase();
      const phone = normalizePhone(String(req.body?.customerPhone || ''));
      if (orderCodeRaw.length < 6 || !phone) {
        res.status(400).json({ success: false, error: 'Order code and customer phone are required.' });
        return;
      }

      const supabase = getSupabaseServer();
      const { data: candidates, error } = await supabase
        .from('orders')
        .select('id, status, payment_method, payment_review_status, total_amount, delivery_fee, rider_name, created_at')
        .eq('customer_phone', phone)
        .order('created_at', { ascending: false })
        .limit(10);

      if (error) throw new Error(error.message);
      const match = (candidates || []).find(o => String(o.id).toLowerCase().startsWith(orderCodeRaw));
      if (!match) {
        res.status(404).json({ success: false, error: 'No matching order found for that phone number and code.' });
        return;
      }

      res.json({
        success: true,
        order: {
          shortCode: String(match.id).slice(0, 8).toUpperCase(),
          status: match.status,
          paymentMethod: match.payment_method,
          paymentReviewStatus: match.payment_review_status,
          totalPayable: Number(match.total_amount || 0) + Number(match.delivery_fee || 0),
          riderName: match.rider_name || null,
          createdAt: match.created_at,
        },
      });
    })
  );

  return router;
}
