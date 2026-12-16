import { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../config/env.js';
import { getSupabaseServer } from '../lib/supabase.js';
import {
  clearAdminSessionCookie,
  createAdminSession,
  getAdminCookieToken,
  getClientIp,
  requireAdminRequest,
  revokeAdminToken,
  setAdminSessionCookie,
  verifyAdminPinDetailed,
  verifyAdminToken,
} from '../middleware/auth.js';
import { csrfAdminGuard } from '../middleware/csrf.js';
import { createAntiBotGuard } from '../middleware/antiBot.js';
import {
  getProofSignedUrl,
  listCancellationsAdmin,
  markRefundPaid,
  reviewRefund,
} from '../services/cancellation.js';
import { createSignedAdminMediaUpload } from '../services/cloudinary.js';
import { getAdminFeedbackDetails, getAdminFeedbackList } from '../services/feedback.js';
import { getAdminLayout, publishLayout, resetLayoutPageDefault, saveLayoutDraft } from '../services/layout.js';
import {
  createCategory,
  createHighlight,
  createMenuItem,
  deleteCategory,
  deleteHighlight,
  deleteMenuItem,
  getAdminMenuData,
  reassignCategoryItems,
  reorderCategories,
  reorderHighlights,
  reorderMenuItems,
  saveKnowledgeMap,
  updateCategory,
  updateHighlight,
  updateMenuItem,
  uploadAdminImage,
  verifyExternalImageUrlServer,
} from '../services/menu.js';
import {
  approvePaymentService,
  getCompletedOrdersService,
  getKitchenOrdersService,
  rejectPaymentService,
  updateOrderStatusService,
} from '../services/order.js';
import { subscribeAdminPush } from '../services/push.js';
import { getConfiguredShopHours, resetShopHours, saveShopHours } from '../services/shopSettings.js';

const asyncRoute =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };

async function requireAdminMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const tokenOrPin =
      (typeof req.body?.token === 'string' && req.body.token) ||
      (typeof req.body?.pin === 'string' && req.body.pin) ||
      undefined;
    await requireAdminRequest(req, tokenOrPin);
    next();
  } catch (err) {
    next(err);
  }
}

export function createAdminRouter(): Router {
  const router = Router();
  router.use(csrfAdminGuard);

  // --- Auth Routes ---
  router.post(
    '/auth/login',
    createAntiBotGuard({ scope: 'admin_login', maxRequests: 10, windowSeconds: 900 }),
    asyncRoute(async (req, res) => {
      try {
        const ip = getClientIp(req);
        const check = await verifyAdminPinDetailed(req.body?.pin, ip);
        if (!check.ok) {
          res.status(check.blocked ? 429 : 401).json({
            success: false,
            blocked: Boolean(check.blocked),
            error: check.error || 'Incorrect PIN.',
          });
          return;
        }
        const { token, expiresAt } = await createAdminSession();
        setAdminSessionCookie(req, res, token);
        res.json({ success: true, expiresAt });
      } catch (err: any) {
        res.status(500).json({ success: false, error: err?.message || 'Unable to sign in right now.' });
      }
    })
  );

  router.post(
    '/auth/validate',
    asyncRoute(async (req, res) => {
      const cookieToken = getAdminCookieToken(req);
      const bodyToken = typeof req.body?.token === 'string' ? req.body.token : undefined;
      const authHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.toLowerCase().startsWith('bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined;
      const token = cookieToken || authHeader || bodyToken;
      if (!token) {
        res.json({ valid: false });
        return;
      }
      const valid = await verifyAdminToken(token);
      res.json({ valid });
    })
  );

  router.post(
    '/auth/logout',
    asyncRoute(async (req, res) => {
      const token = getAdminCookieToken(req) || (typeof req.body?.token === 'string' ? req.body.token : undefined);
      if (token) await revokeAdminToken(token);
      clearAdminSessionCookie(req, res);
      res.json({ success: true });
    })
  );

  // All routes below require authenticated admin session
  router.use(requireAdminMiddleware);

  // --- Shop Operating Hours ---
  router.post('/shop/hours', asyncRoute(async (_req, res) => {
    res.json(await getConfiguredShopHours());
  }));

  router.put('/shop/hours', asyncRoute(async (req, res) => {
    const hours = await saveShopHours(req.body?.openTime, req.body?.closeTime);
    res.json({ success: true, hours });
  }));

  router.post('/shop/hours/reset', asyncRoute(async (_req, res) => {
    const hours = await resetShopHours();
    res.json({ success: true, hours });
  }));

  // --- Layout CMS ---
  router.post('/layout', asyncRoute(async (_req, res) => {
    res.json(await getAdminLayout());
  }));

  router.put('/layout/draft', asyncRoute(async (req, res) => {
    res.json(await saveLayoutDraft(req.body?.draft));
  }));

  router.post('/layout/publish', asyncRoute(async (req, res) => {
    res.json(await publishLayout(req.body?.draft));
  }));

  router.post('/layout/reset-page', asyncRoute(async (req, res) => {
    res.json(await resetLayoutPageDefault(req.body?.pageKey, Boolean(req.body?.publishImmediately)));
  }));

  // --- Cloudinary Signed Media & Menu Catalog ---
  router.post('/media/sign-upload', asyncRoute(async (req, res) => {
    const signed = createSignedAdminMediaUpload({
      folder: req.body?.folder,
      resourceType: req.body?.resourceType || 'image',
      mimeType: String(req.body?.mimeType || ''),
      fileSizeBytes: Number(req.body?.fileSizeBytes || 0),
      fileName: String(req.body?.fileName || ''),
    });
    res.json({ success: true, ...signed });
  }));

  router.post('/menu', asyncRoute(async (_req, res) => {
    res.json(await getAdminMenuData());
  }));

  router.post('/menu/upload-image', asyncRoute(async (req, res) => {
    res.json(await uploadAdminImage({
      folder: req.body?.folder,
      fileName: String(req.body?.fileName || ''),
      mimeType: String(req.body?.mimeType || ''),
      base64Data: String(req.body?.base64Data || ''),
    }));
  }));

  router.post('/menu/validate-image-url', asyncRoute(async (req, res) => {
    res.json(await verifyExternalImageUrlServer(String(req.body?.url || '')));
  }));

  router.post('/menu/items', asyncRoute(async (req, res) => {
    res.json(await createMenuItem(req.body || {}));
  }));

  router.put('/menu/items', asyncRoute(async (req, res) => {
    res.json(await updateMenuItem(req.body || {}));
  }));

  router.delete('/menu/items', asyncRoute(async (req, res) => {
    res.json(await deleteMenuItem(String(req.body?.id || '')));
  }));

  router.post('/menu/items/reorder', asyncRoute(async (req, res) => {
    res.json(await reorderMenuItems(req.body?.orderedIds || []));
  }));

  router.post('/menu/categories', asyncRoute(async (req, res) => {
    res.json(await createCategory(req.body || {}));
  }));

  router.put('/menu/categories', asyncRoute(async (req, res) => {
    res.json(await updateCategory(req.body || {}));
  }));

  router.post('/menu/categories/reassign', asyncRoute(async (req, res) => {
    res.json(await reassignCategoryItems(req.body?.fromCategoryId, req.body?.toCategoryId));
  }));

  router.delete('/menu/categories', asyncRoute(async (req, res) => {
    res.json(await deleteCategory(String(req.body?.id || '')));
  }));

  router.post('/menu/categories/reorder', asyncRoute(async (req, res) => {
    res.json(await reorderCategories(req.body?.orderedIds || []));
  }));

  router.put('/menu/category-images', asyncRoute(async (req, res) => {
    res.json(await saveKnowledgeMap('category_images', req.body?.data || {}));
  }));

  router.post('/menu/highlights', asyncRoute(async (req, res) => {
    res.json(await createHighlight(req.body || {}));
  }));

  router.put('/menu/highlights', asyncRoute(async (req, res) => {
    res.json(await updateHighlight(req.body || {}));
  }));

  router.delete('/menu/highlights', asyncRoute(async (req, res) => {
    res.json(await deleteHighlight(String(req.body?.id || '')));
  }));

  router.put('/menu/highlight-images', asyncRoute(async (req, res) => {
    res.json(await saveKnowledgeMap('highlight_images', req.body?.data || {}));
  }));

  router.post('/menu/highlights/reorder', asyncRoute(async (req, res) => {
    res.json(await reorderHighlights(req.body?.orderedIds || []));
  }));

  // --- Orders & Kitchen ---
  router.post('/orders/kitchen', asyncRoute(async (req, res) => {
    res.json(await getKitchenOrdersService(req.body || {}));
  }));

  router.post('/orders/history', asyncRoute(async (req, res) => {
    res.json(await getCompletedOrdersService(req.body || {}));
  }));

  router.post('/orders/approve-payment', asyncRoute(async (req, res) => {
    res.json(await approvePaymentService(String(req.body?.orderId || '')));
  }));

  router.post('/orders/reject-payment', asyncRoute(async (req, res) => {
    res.json(await rejectPaymentService(String(req.body?.orderId || ''), String(req.body?.reason || '')));
  }));

  router.post('/orders/status', asyncRoute(async (req, res) => {
    res.json(await updateOrderStatusService(req.body || {}));
  }));

  // --- Cancellations & Refunds ---
  router.post('/cancellations/list', asyncRoute(async (req, res) => {
    res.json(await listCancellationsAdmin(req.body || {}));
  }));

  router.post('/cancellations/proof-url', asyncRoute(async (req, res) => {
    res.json(await getProofSignedUrl(String(req.body?.proofPath || '')));
  }));

  router.post('/cancellations/review-refund', asyncRoute(async (req, res) => {
    res.json(await reviewRefund({
      orderId: String(req.body?.orderId || ''),
      action: req.body?.action,
      adminNote: req.body?.adminNote,
    }));
  }));

  router.post('/cancellations/mark-paid', asyncRoute(async (req, res) => {
    res.json(await markRefundPaid({
      orderId: String(req.body?.orderId || ''),
      refundTrxRef: req.body?.refundTrxRef,
      adminNote: req.body?.adminNote,
    }));
  }));

  // --- Feedback ---
  router.post('/feedback/list', asyncRoute(async (req, res) => {
    res.json(await getAdminFeedbackList(req.body || {}));
  }));

  router.post('/feedback/details', asyncRoute(async (req, res) => {
    res.json(await getAdminFeedbackDetails(String(req.body?.feedbackId || '')));
  }));

  // --- Admin Push ---
  router.post('/push/subscribe', asyncRoute(async (req, res) => {
    res.json(await subscribeAdminPush(req.body?.subscription));
  }));

  router.post('/push/test', asyncRoute(async (_req, res) => {
    const publicKey = env.vapidPublicKey;
    const privateKey = env.vapidPrivateKey;
    if (!publicKey || !privateKey) {
      res.json({ success: false, error: 'Server VAPID keys are not configured.' });
      return;
    }
    const webpush = (await import('web-push')).default;
    webpush.setVapidDetails(env.vapidSubject, publicKey, privateKey);

    const supabase = getSupabaseServer();
    const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('role', 'admin');
    if (!subs || subs.length === 0) {
      res.json({ success: false, error: 'No admin push subscriptions registered.' });
      return;
    }
    let delivered = 0;
    let lastError = '';
    const payload = JSON.stringify({
      title: 'Test Kitchen Notification',
      body: 'Your device is ready to receive instant new order notifications!',
      tag: 'admin-test-' + Date.now(),
      data: { url: '/admin/kitchen', status: 'test' },
    });
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { urgency: 'high', TTL: 60 }
        );
        delivered++;
      } catch (err: any) {
        lastError = err?.message || `Status ${err?.statusCode || 'unknown'}`;
        if ([400, 401, 403, 404, 410].includes(err?.statusCode)) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
        }
      }
    }
    res.json({ success: delivered > 0, delivered, total: subs.length, error: delivered === 0 ? lastError : undefined });
  }));

  return router;
}
