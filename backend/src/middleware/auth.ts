import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { getSupabaseServer } from '../lib/supabase.js';
import { checkRateLimit, isRateLimited, resetRateLimit } from '../services/rateLimit.js';
import { assertSameOrAllowedOrigin } from './csrf.js';

export const ADMIN_SESSION_COOKIE = 'amir_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours
const ADMIN_PIN_MAX_ATTEMPTS = 5;
const ADMIN_PIN_LOCKOUT_MS = 15 * 60 * 1000;

export function getAdminCredential(): { pin: string; secret: string } {
  const pin = env.adminPin;
  if (!pin || pin.length < 4) {
    throw new Error('Server misconfigured: ADMIN_PIN environment variable is missing or weak.');
  }
  const secret = env.adminSessionSecret;
  if (!secret || secret.length < 16) {
    throw new Error('Server misconfigured: ADMIN_SESSION_SECRET or service key missing for session signing.');
  }
  return { pin, secret };
}

export function timingSafeCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function normalizeIp(raw: string | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'unknown';
  // Normalize IPv4-mapped IPv6 addresses (e.g., ::ffff:203.0.113.10 -> 203.0.113.10)
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Extracts client IP safely using Express's `req.ip` (governed by `app.set('trust proxy', 1)` in app.ts).
 * Never trusts client-spoofable headers directly (`X-Forwarded-For` leftmost entry, `X-Real-IP`, etc.):
 * behind Railway's single edge proxy, Express extracts the rightmost untrusted hop added by the proxy.
 */
export function getClientIp(req?: Request): string {
  if (!req) return 'unknown';
  return normalizeIp(req.ip || req.socket?.remoteAddress);
}

export function extractBearerToken(req?: Request): string | undefined {
  if (!req) return undefined;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function getAdminCookieToken(req?: Request): string | undefined {
  if (!req) return undefined;
  const raw = req.cookies?.[ADMIN_SESSION_COOKIE];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function isRequestHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (host.startsWith('localhost') || host.startsWith('127.0.0.1')) {
    return proto === 'https';
  }
  return proto === 'https' || env.isProduction;
}

export function setAdminSessionCookie(
  req: Request,
  res: Response,
  token: string,
  maxAgeSeconds = ADMIN_SESSION_TTL_SECONDS
): void {
  const secure = isRequestHttps(req);
  const sameSite: 'none' | 'lax' = secure && env.adminCookieSameSite === 'none' ? 'none' : 'lax';
  res.cookie(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearAdminSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req);
  const sameSite: 'none' | 'lax' = secure && env.adminCookieSameSite === 'none' ? 'none' : 'lax';
  res.clearCookie(ADMIN_SESSION_COOKIE, {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
  });
}

export async function verifyAdminPinDetailed(
  pin?: string,
  clientIp?: string
): Promise<{ ok: boolean; blocked?: boolean; error?: string }> {
  const ip = clientIp || 'unknown';
  const lockKey = `admin_login:${ip}`;

  const locked = await isRateLimited(lockKey, ADMIN_PIN_MAX_ATTEMPTS, { strict: true });
  if (locked) {
    return {
      ok: false,
      blocked: true,
      error: 'Too many invalid PIN attempts. Admin login is locked for 15 minutes.',
    };
  }

  let expectedPin = '';
  try {
    expectedPin = getAdminCredential().pin;
  } catch {
    return { ok: false, error: 'Admin authentication is not configured on the server.' };
  }

  if (typeof pin === 'string' && timingSafeCompare(pin.trim(), expectedPin)) {
    await resetRateLimit(lockKey);
    return { ok: true };
  }

  const stillAllowed = await checkRateLimit(
    ip,
    'admin_login',
    ADMIN_PIN_MAX_ATTEMPTS,
    ADMIN_PIN_LOCKOUT_MS,
    { strict: true }
  );
  if (!stillAllowed) {
    return {
      ok: false,
      blocked: true,
      error: 'Too many invalid PIN attempts. Admin login is locked for 15 minutes.',
    };
  }

  return { ok: false, error: 'Incorrect PIN.' };
}

export async function verifyAdminPin(pin?: string, clientIp?: string): Promise<boolean> {
  const res = await verifyAdminPinDetailed(pin, clientIp);
  return res.ok;
}

function buildSignedTokenPayload(): { token: string; expiresAtIso: string; tokenHash: string } {
  const { secret } = getAdminCredential();
  const exp = Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp, nonce })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const token = `${payload}.${sig}`;
  return {
    token,
    expiresAtIso: new Date(exp).toISOString(),
    tokenHash: hashSessionToken(token),
  };
}

function verifyTokenCrypto(token: string): boolean {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;

  try {
    const { secret } = getAdminCredential();
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    if (!timingSafeCompare(sig, expectedSig)) return false;

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (decoded.role !== 'admin') return false;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

export async function createAdminSession(): Promise<{ token: string; expiresAt: string }> {
  const { token, expiresAtIso, tokenHash } = buildSignedTokenPayload();
  const supabase = getSupabaseServer();
  const { error } = await supabase.from('admin_sessions').insert({
    token_hash: tokenHash,
    expires_at: expiresAtIso,
  });

  if (error) {
    console.error('[createAdminSession] DB insert error:', error);
    throw new UserFacingError(
      'Unable to persist admin session. Please apply the latest database security migration.',
      'db_migration_needed'
    );
  }

  return { token, expiresAt: expiresAtIso };
}

export async function verifyAdminToken(token: string): Promise<boolean> {
  if (!verifyTokenCrypto(token)) return false;
  try {
    const supabase = getSupabaseServer();
    const tokenHash = hashSessionToken(token);
    const { data, error } = await supabase
      .from('admin_sessions')
      .select('token_hash, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error) {
      console.error('[verifyAdminToken] DB error:', error);
      return false;
    }
    if (!data || data.revoked_at) return false;
    if (new Date(data.expires_at).getTime() <= Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

export async function revokeAdminToken(token?: string): Promise<void> {
  if (!token) return;
  try {
    const supabase = getSupabaseServer();
    const tokenHash = hashSessionToken(token);
    const { error } = await supabase
      .from('admin_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .eq('token_hash', tokenHash)
      .is('revoked_at', null);

    if (error) {
      console.error('[revokeAdminToken] DB error:', error);
    }
  } catch (err) {
    console.error('[revokeAdminToken] Unexpected error:', err);
  }
}

export async function requireAdminRequest(req: Request, bodyTokenOrPin?: string): Promise<boolean> {
  const cookieToken = getAdminCookieToken(req);
  if (cookieToken) {
    assertSameOrAllowedOrigin(req);
    if (await verifyAdminToken(cookieToken)) {
      return true;
    }
  }

  const bearerToken = extractBearerToken(req);
  if (bearerToken && (await verifyAdminToken(bearerToken))) {
    return true;
  }

  const fallback = String(bodyTokenOrPin || '').trim();
  if (fallback && fallback.includes('.')) {
    if (await verifyAdminToken(fallback)) {
      return true;
    }
  }

  if (fallback && !fallback.includes('.')) {
    if (await verifyAdminPin(fallback, getClientIp(req))) {
      return true;
    }
  }

  throw new UserFacingError('Unauthorized: Invalid or expired Admin Session', 'unauthorized', 401);
}

export async function isAdminViewerRequest(req: Request): Promise<boolean> {
  try {
    await requireAdminRequest(req);
    return true;
  } catch {
    return false;
  }
}
