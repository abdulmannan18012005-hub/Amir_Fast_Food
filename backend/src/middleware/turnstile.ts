import type { NextFunction, Request, Response } from 'express';
import { env, isTurnstileConfigured } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { getClientIp } from './auth.js';

export interface TurnstileVerificationResult {
  ok: boolean;
  bypassed?: boolean;
  errorCodes?: string[];
}

export type TurnstileVerifierFn = (token: string, remoteIp: string) => Promise<TurnstileVerificationResult>;

let _testTurnstileVerifier: TurnstileVerifierFn | null = null;
let _warnedUnconfigured = false;

export function setTurnstileVerifierForTesting(fn: TurnstileVerifierFn | null): void {
  _testTurnstileVerifier = fn;
}

export async function verifyTurnstileToken(
  token: string | undefined | null,
  remoteIp: string
): Promise<TurnstileVerificationResult> {
  const cleanToken = String(token || '').trim();

  if (_testTurnstileVerifier) {
    return _testTurnstileVerifier(cleanToken, remoteIp);
  }

  if (!isTurnstileConfigured()) {
    if (!_warnedUnconfigured) {
      _warnedUnconfigured = true;
      console.warn('[Turnstile] CLOUDFLARE_TURNSTILE_SECRET_KEY is not set; skipping strict challenge verification until configured.');
    }
    return { ok: true, bypassed: true };
  }

  if (!cleanToken) {
    return { ok: false, errorCodes: ['missing-input-response'] };
  }

  const body = new URLSearchParams();
  body.set('secret', env.turnstileSecretKey);
  body.set('response', cleanToken);
  if (remoteIp && remoteIp !== 'unknown') {
    body.set('remoteip', remoteIp);
  }

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return { ok: false, errorCodes: [`http-${res.status}`] };
    }

    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (data?.success === true) {
      return { ok: true };
    }
    return { ok: false, errorCodes: Array.isArray(data?.['error-codes']) ? data['error-codes'] : ['invalid-input-response'] };
  } catch (err) {
    console.error('[Turnstile] siteverify request failed:', err instanceof Error ? err.message : err);
    return { ok: false, errorCodes: ['verification-timeout'] };
  }
}

export function extractTurnstileToken(req: Request): string {
  const headerToken = req.headers['x-turnstile-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const bodyToken = req.body?.turnstileToken || req.body?.['cf-turnstile-response'];
  return typeof bodyToken === 'string' ? bodyToken.trim() : '';
}

export function requireTurnstile(req: Request, _res: Response, next: NextFunction): void {
  const token = extractTurnstileToken(req);
  const ip = getClientIp(req);
  verifyTurnstileToken(token, ip)
    .then(result => {
      if (!result.ok) {
        return next(
          new UserFacingError(
            'Human verification failed or expired. Please complete the Cloudflare verification and try again.',
            'turnstile_failed',
            403
          )
        );
      }
      return next();
    })
    .catch(next);
}
