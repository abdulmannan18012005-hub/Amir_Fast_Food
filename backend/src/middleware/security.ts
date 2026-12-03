import helmet from 'helmet';
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { UserFacingError, toSafeError } from '../lib/errors.js';

export const helmetMiddleware = helmet({
  contentSecurityPolicy: false, // API-only Express backend; frontend CSP enforced by Vercel
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
});

export function noStoreSensitiveHeaders(req: Request, res: Response, next: NextFunction): void {
  const p = req.path || '';
  if (
    p.startsWith('/api/admin') ||
    p.startsWith('/api/orders') ||
    p.startsWith('/api/cancellation') ||
    p.startsWith('/api/integrations')
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

export const errorHandler: ErrorRequestHandler = (err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err && typeof err.message === 'string' && err.message.startsWith('Origin not allowed by CORS')) {
    res.status(403).json({ success: false, error: 'Cross-origin request blocked by CORS policy.' });
    return;
  }

  if (err?.type === 'entity.too.large') {
    res.status(413).json({ success: false, error: 'Request payload is too large.' });
    return;
  }

  if (err instanceof UserFacingError || err?.isUserFacing) {
    res.status(err.httpStatus || 400).json({
      success: false,
      code: err.code || 'validation',
      error: err.message,
    });
    return;
  }

  console.error('[Express Unhandled Error]:', err instanceof Error ? err.stack : err);
  res.status(500).json({
    success: false,
    code: 'validation',
    error: toSafeError(err),
  });
};
