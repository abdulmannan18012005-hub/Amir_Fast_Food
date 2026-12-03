import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { isOriginAllowed } from './cors.js';

/**
 * Verifies that browser-originated cookie-authenticated admin requests originate from
 * an explicitly allowlisted frontend domain (defends against cross-site request forgery).
 */
export function assertSameOrAllowedOrigin(req: Request): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) {
    if (!isOriginAllowed(origin)) {
      throw new UserFacingError('Cross-origin admin request blocked.', 'unauthorized', 403);
    }
    return;
  }

  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim()) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!isOriginAllowed(refOrigin)) {
        throw new UserFacingError('Cross-origin referer blocked.', 'unauthorized', 403);
      }
    } catch (err) {
      if (err instanceof UserFacingError) throw err;
    }
    return;
  }

  // In production, if a browser uses cookies without Origin/Referer headers on state-changing requests, allow bearer token or require Fetch-Site check
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (env.isProduction && secFetchSite === 'cross-site' && !req.headers.authorization) {
    // SameSite=None cross-origin requests from Vercel to Railway will send Origin header cleanly; block bare forged forms lacking Origin
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
      throw new UserFacingError('Missing request Origin header for cross-origin mutation.', 'unauthorized', 403);
    }
  }
}

export function csrfAdminGuard(req: Request, _res: Response, next: NextFunction): void {
  try {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
      assertSameOrAllowedOrigin(req);
    }
    next();
  } catch (err) {
    next(err);
  }
}
