import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  env,
  getPublicRuntimeConfig,
  isBrevoConfigured,
  isChatwootApiConfigured,
  isCloudinaryConfigured,
  isGmailRestConfigured,
} from '../config/env.js';
import { UserFacingError, toSafeError } from '../lib/errors.js';
import { calculateDeliveryFee, calculateDistanceKm } from '../lib/pricing.js';
import {
  formatShopHoursRange,
  getShopStatus,
  MAX_ORDERS_PER_DEVICE_PER_DAY,
  SHOP_COD_FEE,
  SHOP_COD_THRESHOLD,
  SHOP_DELIVERY_FEE_PER_KM,
  SHOP_DELIVERY_MAX_KM,
  SHOP_DELIVERY_RADIUS_FREE_KM,
  SHOP_PHONE_DISPLAY,
  SHOP_WHATSAPP,
} from '../lib/shop.js';
import { getClientIp } from '../middleware/auth.js';
import { createAntiBotGuard } from '../middleware/antiBot.js';
import { handleAmirBotChatRequest } from '../services/chatEngine.js';
import { authorizeCustomerCancellationProof, cancelOrderCustomer, uploadCancellationProof } from '../services/cancellation.js';
import { createSignedRefundProofUpload } from '../services/cloudinary.js';
import { getDeviceDailyUsage } from '../services/deviceLimit.js';
import { getFeedbackForOrder, submitFeedback } from '../services/feedback.js';
import { getPublishedLayout } from '../services/layout.js';
import { forwardGeocode, reverseGeocode } from '../services/location.js';
import {
  getCategories,
  getCategoryImages,
  getHighlightImages,
  getHighlights,
  getMenuItems,
  refreshCartPrices,
  searchMenuItems,
} from '../services/menu.js';
import { createOrderService, getPublicOrdersService } from '../services/order.js';
import { getVapidPublicKey, subscribeCustomerPush } from '../services/push.js';
import { getConfiguredShopHours, resolveEffectiveNow } from '../services/shopSettings.js';
import {
  clearCustomerSupportConversation,
  getCustomerSupportMessages,
  getCustomerSupportStatus,
  sendCustomerSupportMessage,
} from '../services/customerSupport.js';

const asyncRoute =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };

export function createPublicRouter(): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      service: 'amir-fast-food-backend',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: {
        rss: Math.round(mem.rss / 1024 / 1024),
        heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
      },
      integrations: {
        supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseServiceRoleKey),
        geminiConfigured: Boolean(env.geminiApiKey),
        geminiModel: env.geminiModel,
        cloudinaryConfigured: isCloudinaryConfigured(),
        gmailRestConfigured: isGmailRestConfigured(),
        brevoFallbackConfigured: isBrevoConfigured(),
        antiBotProtection: 'native-rate-limit-honeypot-origin',
        chatwootBridgeConfigured: isChatwootApiConfigured(),
      },
    });
  });

  router.get(
    '/llms.txt',
    asyncRoute(async (_req, res) => {
      const hours = await getConfiguredShopHours();
      const range = formatShopHoursRange(hours);
      const body = [
        '# Amir Fast Food',
        '',
        '> Shawarma, smash burgers and combos in Kakazai, Lahore, Pakistan.',
        '',
        '## Pages',
        '',
        '- [Home](https://amir-fast-food.vercel.app/)',
        '- [Menu](https://amir-fast-food.vercel.app/menu)',
        '- [Locations](https://amir-fast-food.vercel.app/locations)',
        '- [Checkout](https://amir-fast-food.vercel.app/checkout)',
        '- [Privacy Policy](https://amir-fast-food.vercel.app/privacy)',
        '- [Terms of Use](https://amir-fast-food.vercel.app/terms)',
        '',
        '## Contact',
        '',
        `- Phone: ${SHOP_PHONE_DISPLAY}`,
        `- WhatsApp: https://wa.me/${SHOP_WHATSAPP}`,
        '- Facebook: https://www.facebook.com/Amirfastfoodofficial/',
        '- Address: Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, Pakistan',
        '',
        '## Hours',
        '',
        `${range} PKT (daily)`,
        '',
        '## Delivery',
        '',
        `Free delivery within ${SHOP_DELIVERY_RADIUS_FREE_KM} km. PKR ${SHOP_DELIVERY_FEE_PER_KM}/extra km beyond ${SHOP_DELIVERY_RADIUS_FREE_KM} km up to ${SHOP_DELIVERY_MAX_KM} km max. COD fee PKR ${SHOP_COD_FEE} if subtotal < PKR ${SHOP_COD_THRESHOLD}.`,
        '',
      ].join('\n');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      res.status(200).send(body);
    })
  );

  router.get('/api/config/public', (_req, res) => {
    res.json(getPublicRuntimeConfig());
  });

  router.get(
    '/api/shop/status',
    asyncRoute(async (req, res) => {
      const now = resolveEffectiveNow();
      const configuredHours = await getConfiguredShopHours();
      const status = getShopStatus(now, configuredHours);
      let quota = { limit: MAX_ORDERS_PER_DEVICE_PER_DAY, used: 0, remaining: MAX_ORDERS_PER_DEVICE_PER_DAY, resetLabel: '' };
      try {
        quota = await getDeviceDailyUsage(now, req, res);
      } catch (err) {
        console.warn('[GET /api/shop/status] device usage skipped:', err);
      }
      res.json({
        ...status,
        serverNow: now.toISOString(),
        deviceDailyLimit: quota.limit,
        deviceDailyUsed: quota.used,
        deviceDailyRemaining: quota.remaining,
        deviceResetLabel: quota.resetLabel,
      });
    })
  );

  router.get(
    '/api/shop/hours',
    asyncRoute(async (_req, res) => {
      const hours = await getConfiguredShopHours();
      res.json(hours);
    })
  );

  router.get(
    '/api/layout/published',
    asyncRoute(async (_req, res) => {
      const layout = await getPublishedLayout();
      res.json(layout);
    })
  );

  router.get(
    '/api/menu/categories',
    asyncRoute(async (_req, res) => {
      res.json(await getCategories());
    })
  );

  router.get(
    '/api/menu/items',
    asyncRoute(async (req, res) => {
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      res.json(await getMenuItems(category));
    })
  );

  router.get(
    '/api/menu/search',
    asyncRoute(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      res.json(await searchMenuItems(q));
    })
  );

  router.post(
    '/api/menu/refresh-cart',
    asyncRoute(async (req, res) => {
      const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds : [];
      res.json(await refreshCartPrices(itemIds));
    })
  );

  router.get(
    '/api/menu/category-images',
    asyncRoute(async (_req, res) => {
      res.json(await getCategoryImages());
    })
  );

  router.get(
    '/api/menu/highlight-images',
    asyncRoute(async (_req, res) => {
      res.json(await getHighlightImages());
    })
  );

  router.get(
    '/api/menu/highlights',
    asyncRoute(async (_req, res) => {
      res.json(await getHighlights());
    })
  );

  router.post(
    '/api/location/reverse-geocode',
    asyncRoute(async (req, res) => {
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      res.json(await reverseGeocode(lat, lng, req));
    })
  );

  router.post(
    '/api/pricing/quote-delivery',
    asyncRoute(async (req, res) => {
      let distanceKm = 0;
      let lat = req.body?.lat ?? null;
      let lng = req.body?.lng ?? null;
      const address = String(req.body?.address || '');
      const subtotal = Number(req.body?.subtotal || 0);
      const paymentMethod = req.body?.paymentMethod === 'online_transfer' ? 'online_transfer' : 'cod';

      if ((lat === undefined || lat === null || !Number.isFinite(Number(lat))) && address.trim().length > 5) {
        const coords = await forwardGeocode(address);
        if (coords) {
          lat = coords.lat;
          lng = coords.lng;
        }
      }

      const addressLocated =
        typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng);
      if (addressLocated) {
        distanceKm = calculateDistanceKm(lat, lng);
      }

      if (distanceKm > 15) {
        res.json({ ok: false, error: 'Sorry, your address is beyond our 15 KM delivery area.' });
        return;
      }

      const pricing = calculateDeliveryFee(subtotal, distanceKm, paymentMethod);
      res.json({
        ok: true,
        addressLocated,
        distanceKm,
        codFee: pricing.codFee,
        distanceFee: pricing.distanceFee,
        totalDeliveryFee: pricing.totalDeliveryFee,
        total: subtotal + pricing.totalDeliveryFee,
      });
    })
  );

  router.post(
    '/api/chat',
    createAntiBotGuard({ scope: 'chat', maxRequests: 30, windowSeconds: 60 }),
    asyncRoute(async (req, res) => {
      const result = await handleAmirBotChatRequest(req.body || {}, { clientIp: getClientIp(req) });
      res.json(result);
    })
  );

  router.post(
    '/api/orders',
    createAntiBotGuard({ scope: 'orders', maxRequests: 12, windowSeconds: 600 }),
    asyncRoute(async (req, res) => {
      const result = await createOrderService(req.body || {}, req, res);
      res.json(result);
    })
  );

  router.post(
    '/api/orders/public',
    asyncRoute(async (req, res) => {
      const result = await getPublicOrdersService(req.body || { orderIds: [] }, req);
      res.json(result);
    })
  );

  router.post(
    '/api/cancellation/sign-upload',
    createAntiBotGuard({ scope: 'cancel_sign', maxRequests: 15, windowSeconds: 600 }),
    asyncRoute(async (req, res) => {
      const orderId = String(req.body?.orderId || '').trim();
      const cancellationToken = String(req.body?.cancellationToken || '').trim();
      await authorizeCustomerCancellationProof({ orderId, cancellationToken, clientIp: getClientIp(req) });
      const signed = createSignedRefundProofUpload({
        orderId,
        mimeType: String(req.body?.mimeType || ''),
        fileSizeBytes: Number(req.body?.fileSizeBytes || 0),
        fileName: String(req.body?.fileName || ''),
      });
      res.json({ success: true, ...signed });
    })
  );

  router.post(
    '/api/cancellation/upload-proof',
    createAntiBotGuard({ scope: 'cancel_upload', maxRequests: 15, windowSeconds: 600 }),
    asyncRoute(async (req, res) => {
      const result = await uploadCancellationProof({
        orderId: String(req.body?.orderId || ''),
        cancellationToken: String(req.body?.cancellationToken || ''),
        fileName: String(req.body?.fileName || ''),
        mimeType: String(req.body?.mimeType || ''),
        base64Data: String(req.body?.base64Data || ''),
        req,
        clientIp: getClientIp(req),
      });
      res.json(result);
    })
  );

  router.post(
    '/api/cancellation/cancel',
    createAntiBotGuard({ scope: 'cancel_submit', maxRequests: 15, windowSeconds: 600 }),
    asyncRoute(async (req, res) => {
      const result = await cancelOrderCustomer({
        orderId: String(req.body?.orderId || ''),
        cancellationToken: String(req.body?.cancellationToken || ''),
        reason: String(req.body?.reason || ''),
        proofPath: req.body?.proofPath ? String(req.body.proofPath) : undefined,
        clientIp: getClientIp(req),
      });
      res.json(result);
    })
  );

  router.post(
    '/api/feedback',
    createAntiBotGuard({ scope: 'feedback', maxRequests: 10, windowSeconds: 600 }),
    asyncRoute(async (req, res) => {
      const result = await submitFeedback(req.body || {}, getClientIp(req));
      res.json(result);
    })
  );

  router.get(
    '/api/feedback/:orderId',
    asyncRoute(async (req, res) => {
      const orderId = Array.isArray(req.params.orderId) ? req.params.orderId[0] : req.params.orderId;
      res.json(await getFeedbackForOrder(orderId || ''));
    })
  );

  router.post('/api/push/vapid-key', (_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  });

  router.post(
    '/api/push/subscribe',
    asyncRoute(async (req, res) => {
      const result = await subscribeCustomerPush(String(req.body?.orderId || ''), req.body?.subscription);
      res.json(result);
    })
  );

  // --- Customer Support (Website -> Backend -> Chatwoot -> n8n Workflow 2 -> Gemini -> Chatwoot -> Customer) ---
  router.get(
    '/api/support/status',
    asyncRoute(async (_req, res) => {
      res.json(await getCustomerSupportStatus());
    })
  );

  router.get(
    '/api/support/messages',
    asyncRoute(async (req, res) => {
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
      const result = await getCustomerSupportMessages(sessionId, getClientIp(req));
      res.status(result.serviceAvailable ? 200 : 503).json(result);
    })
  );

  router.post(
    '/api/support/message',
    asyncRoute(async (req, res) => {
      const result = await sendCustomerSupportMessage({
        sessionId: String(req.body?.sessionId || ''),
        message: String(req.body?.message || ''),
        customerName: req.body?.customerName ? String(req.body.customerName) : undefined,
        clientIp: getClientIp(req),
      });
      res.status(result.serviceAvailable ? 200 : 503).json(result);
    })
  );

  router.post(
    '/api/support/clear',
    asyncRoute(async (req, res) => {
      const result = await clearCustomerSupportConversation({
        sessionId: String(req.body?.sessionId || ''),
        clientIp: getClientIp(req),
      });
      res.status(result.serviceAvailable ? 200 : 503).json(result);
    })
  );

  // Unused import safety
  void UserFacingError;
  void toSafeError;

  return router;
}
