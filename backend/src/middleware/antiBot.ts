import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { UserFacingError } from '../lib/errors.js';
import { getClientIp } from './auth.js';
import { isOriginAllowed } from './cors.js';
import { checkRateLimit } from '../services/rateLimit.js';

export interface AntiBotOptions {
  /** Distributed rate-limit bucket name */
  scope: string;
  /** Max requests allowed per client IP within windowSeconds */
  maxRequests: number;
  /** Sliding window in seconds (converted to milliseconds for checkRateLimit) */
  windowSeconds: number;
  /** Enforce Origin/Referer allowlist when headers are sent (default true) */
  checkOrigin?: boolean;
}

type OriginCheckResult = { ok: true } | { ok: false };

function validateOriginAndReferer(req: Request): OriginCheckResult {
  const rawOrigin = req.headers.origin;
  if (rawOrigin !== undefined) {
    if (typeof rawOrigin !== 'string' || !rawOrigin.trim()) {
      return { ok: false };
    }
    const trimmed = rawOrigin.trim();
    // Reject literal "null" origins (sandboxed iframes / data URLs) and malformed origins
    if (trimmed.toLowerCase() === 'null') {
      return { ok: false };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false };
      }
      if (!isOriginAllowed(parsed.origin)) {
        return { ok: false };
      }
    } catch {
      return { ok: false };
    }
  }

  const rawReferer = req.headers.referer;
  if (rawReferer !== undefined) {
    if (typeof rawReferer !== 'string' || !rawReferer.trim()) {
      return { ok: false };
    }
    try {
      const parsed = new URL(rawReferer.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false };
      }
      if (!isOriginAllowed(parsed.origin)) {
        return { ok: false };
      }
    } catch {
      // Reject malformed Referer headers instead of silently bypassing
      return { ok: false };
    }
  }

  return { ok: true };
}

function hasFilledHoneypot(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  const candidates = [b.website, b.website_honeypot, b._hp, b.honeypot];
  return candidates.some(val => typeof val === 'string' && val.trim().length > 0);
}

/**
 * Self-hosted, zero-third-party anti-bot middleware.
 * Combines three free, domain-independent protections without relying on external CAPTCHA providers:
 *   1. Honeypot trap detection (blocks automated form-filling bots with HTTP 403).
 *   2. Strict Origin & Referer parsing + allowlist validation (blocks malformed, "null", and unauthorized origins).
 *   3. Distributed per-IP rate limiting via Supabase RPC with automatic in-memory fallback (`strict: false`),
 *      using Express's trusted-proxy `req.ip` (resistant to spoofed proxy headers).
 */
export function createAntiBotGuard(options: AntiBotOptions): RequestHandler {
  const { scope, maxRequests, windowSeconds, checkOrigin = true } = options;
  const windowMs = Math.max(1000, Math.round(windowSeconds * 1000));

  return (req: Request, _res: Response, next: NextFunction): void => {
    // 1. Honeypot check
    if (hasFilledHoneypot(req.body)) {
      return next(
        new UserFacingError(
          'Request could not be verified. Please reload the page and try again.',
          'bot_check_failed',
          403
        )
      );
    }

    // 2. Origin / Referer validation (rejects malformed, "null", and unauthorized origins)
    if (checkOrigin) {
      const originCheck = validateOriginAndReferer(req);
      if (!originCheck.ok) {
        return next(
          new UserFacingError(
            'Request blocked by origin security policy.',
            'bot_check_failed',
            403
          )
        );
      }
    }

    // 3. Distributed per-IP rate limiting (with built-in in-memory fallback when strict=false)
    const ip = getClientIp(req);
    checkRateLimit(ip, `antibot:${scope}`, maxRequests, windowMs, { strict: false })
      .then(allowed => {
        if (!allowed) {
          return next(
            new UserFacingError(
              'Too many requests. Please wait a moment and try again.',
              'rate_limited',
              429
            )
          );
        }
        return next();
      })
      .catch(next);
  };
}
