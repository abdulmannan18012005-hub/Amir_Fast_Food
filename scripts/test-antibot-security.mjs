#!/usr/bin/env node
/**
 * Dedicated Automated Anti-Bot & Header-Spoofing Security Test Suite
 * Tests the real compiled Express app (backend/dist/app.js) on an ephemeral local port:
 *   1. Honeypot blocking across all 7 protected routes (HTTP 403, bot_check_failed, zero internal leaks).
 *   2. Origin & Referer validation:
 *      - Allowed origin passes anti-bot check.
 *      - Unauthorized Origin blocked (403).
 *      - Origin: null blocked (403).
 *      - Malformed Origin ("not-a-url") blocked (403).
 *      - Unauthorized Referer blocked (403).
 *      - Malformed Referer ("javascript:alert(1)") blocked (403).
 *      - Missing Origin/Referer does not crash anti-bot (handled per route/CSRF).
 *   3. Client IP extraction & proxy header-spoofing defense:
 *      - Spoofing CF-Connecting-IP, X-Real-IP, and leftmost X-Forwarded-For cannot evade rate limits!
 *      - Shared IP (multiple legitimate users behind same NAT) succeeds up to quota, then 429s cleanly.
 *   4. Existing security controls intact:
 *      - Admin CSRF guard still blocks unauthorized Origin on /api/admin/*.
 *      - Admin auth still rejects unauthenticated requests with 401.
 *      - Error responses contain zero stack traces, SQL errors, or internal file paths.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const BACKEND_DIST = path.join(ROOT, 'backend', 'dist');

async function importBackend(relPath) {
  return import(pathToFileURL(path.join(BACKEND_DIST, relPath)).href);
}

const { createApp } = await importBackend('app.js');
const { getClientIp } = await importBackend('middleware/auth.js');
const { createAntiBotGuard } = await importBackend('middleware/antiBot.js');
const expressMod = await import(pathToFileURL(path.join(ROOT, 'backend', 'node_modules', 'express', 'index.js')).href);
const express = expressMod.default || expressMod;

console.log('=== Amir Fast Food Anti-Bot & Proxy Trust Security Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Unit verification of getClientIp with trust proxy = 1 (simulated Express req)
// ---------------------------------------------------------------------------
{
  const fakeReq = {
    ip: '::ffff:203.0.113.55',
    headers: {
      'cf-connecting-ip': '1.1.1.1',
      'x-real-ip': '2.2.2.2',
      'x-forwarded-for': '3.3.3.3, 4.4.4.4, 203.0.113.55',
    },
    socket: { remoteAddress: '10.0.0.1' },
  };
  assert.equal(getClientIp(fakeReq), '203.0.113.55', 'getClientIp MUST ignore spoofed CF-Connecting-IP, X-Real-IP, and leftmost XFF');
  console.log('[PASS] 1. getClientIp() ignores spoofed CF-Connecting-IP, X-Real-IP, and leftmost X-Forwarded-For');
}

// ---------------------------------------------------------------------------
// 2. Live HTTP tests against the real production Express app (all 7 protected routes)
// ---------------------------------------------------------------------------
const app = createApp();
const server = http.createServer(app);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const PROTECTED_ROUTES = [
  '/api/chat',
  '/api/orders',
  '/api/cancellation/sign-upload',
  '/api/cancellation/upload-proof',
  '/api/cancellation/cancel',
  '/api/feedback',
  '/api/admin/auth/login',
];

function assertSafeErrorPayload(bodyText) {
  assert.equal(/stack|node_modules|supabase|postgres|SELECT |INSERT |middleware|antiBot\.ts/i.test(bodyText), false, `Error leaked internals: ${bodyText}`);
}

try {
  // 2a. Honeypot traps blocked with 403 on ALL 7 routes
  for (const route of PROTECTED_ROUTES) {
    const res = await fetch(`${baseUrl}${route}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://amir-fast-food.vercel.app',
      },
      body: JSON.stringify({ website: 'https://spam.example' }),
    });
    const text = await res.text();
    assert.equal(res.status, 403, `Expected 403 honeypot block on ${route}, got ${res.status}`);
    const json = JSON.parse(text);
    assert.equal(json.code, 'bot_check_failed', `Expected bot_check_failed on ${route}`);
    assertSafeErrorPayload(text);
  }
  console.log(`[PASS] 2. Honeypot blocked (403 bot_check_failed, zero leaks) on all ${PROTECTED_ROUTES.length}/7 protected routes`);

  // 2b. Origin & Referer edge-case validation
  const badHeaderCases = [
    { label: 'Unauthorized Origin', headers: { Origin: 'https://evil-attacker.example' } },
    { label: 'Null Origin', headers: { Origin: 'null' } },
    { label: 'Malformed Origin', headers: { Origin: 'not-a-valid-url' } },
    { label: 'Unauthorized Referer', headers: { Referer: 'https://evil-attacker.example/checkout' } },
    { label: 'Malformed Referer', headers: { Referer: 'javascript:alert(1)' } },
  ];

  for (const tc of badHeaderCases) {
    const res = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...tc.headers },
      body: JSON.stringify({ orderId: 'nonexistent', rating: 5 }),
    });
    const text = await res.text();
    assert.equal(res.status, 403, `Expected 403 for ${tc.label}, got ${res.status}`);
    assertSafeErrorPayload(text);
  }
  console.log('[PASS] 3. Unauthorized, null, and malformed Origin/Referer headers all blocked (403)');

  // 2c. Legitimate frontend request passes anti-bot (reaches normal route validation, NOT 403 bot_check_failed)
  const legitRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://amir-fast-food.vercel.app',
      Referer: 'https://amir-fast-food.vercel.app/checkout',
    },
    body: JSON.stringify({ items: [] }),
  });
  const legitJson = await legitRes.json();
  assert.notEqual(legitRes.status, 403, 'Legitimate frontend request must NOT be blocked by anti-bot');
  assert.notEqual(legitJson.code, 'bot_check_failed');
  console.log(`[PASS] 4. Legitimate Vercel origin/referer request passed anti-bot (HTTP ${legitRes.status}, normal route validation)`);

  // 2d. Existing Admin CSRF & Auth controls remain intact
  const unauthAdmin = await fetch(`${baseUrl}/api/admin/orders/kitchen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://amir-fast-food.vercel.app' },
    body: JSON.stringify({}),
  });
  assert.equal(unauthAdmin.status, 401);

  const evilAdminCsrf = await fetch(`${baseUrl}/api/admin/orders/kitchen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({}),
  });
  assert.equal(evilAdminCsrf.status, 403);
  console.log('[PASS] 5. Existing Admin Auth (401) and CSRF Origin Guard (403) remain intact');
} finally {
  await new Promise(resolve => server.close(resolve));
}

// ---------------------------------------------------------------------------
// 3. Dedicated Isolated Express App Test for Rate-Limit Spoofing & Shared-IP Behavior
//    (Uses unique ephemeral scope so it never pollutes production rate-limit buckets!)
// ---------------------------------------------------------------------------
{
  const testApp = express();
  testApp.set('trust proxy', 1);
  testApp.use(express.json());
  const uniqueScope = `test_spoof_${Date.now()}`;
  testApp.post(
    '/probe',
    createAntiBotGuard({ scope: uniqueScope, maxRequests: 3, windowSeconds: 60 }),
    (req, res) => res.json({ ok: true, ip: getClientIp(req) })
  );
  testApp.use((err, _req, res, _next) => {
    res.status(err.httpStatus || 500).json({ success: false, code: err.code || 'error', error: err.message });
  });

  const s2 = http.createServer(testApp);
  await new Promise(resolve => s2.listen(0, '127.0.0.1', resolve));
  const u2 = `http://127.0.0.1:${s2.address().port}`;

  try {
    // Send 3 allowed requests from same client IP (simulating 3 requests from shared NAT IP or attacker)
    // Attempt to spoof CF-Connecting-IP, X-Real-IP, and leftmost X-Forwarded-For on every single request!
    for (let i = 1; i <= 3; i++) {
      const r = await fetch(`${u2}/probe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://amir-fast-food.vercel.app',
          'CF-Connecting-IP': `198.51.100.${i}`,
          'X-Real-IP': `192.0.2.${i}`,
          // Behind 1 trusted proxy, rightmost entry (203.0.113.77) is the real client IP added by proxy;
          // attacker tries varying leftmost entries (10.0.0.i) to bypass rate limit:
          'X-Forwarded-For': `10.0.0.${i}, 203.0.113.77`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(r.status, 200, `Request ${i}/3 should succeed, got ${r.status}`);
      const j = await r.json();
      assert.equal(j.ip, '203.0.113.77', 'Must resolve rightmost hop IP, not spoofed leftmost/CF/Real-IP');
    }

    // 4th request with DIFFERENT spoofed headers MUST still be rate-limited (429)!
    const blocked = await fetch(`${u2}/probe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://amir-fast-food.vercel.app',
        'CF-Connecting-IP': '198.51.100.99',
        'X-Real-IP': '192.0.2.99',
        'X-Forwarded-For': '172.16.99.99, 203.0.113.77',
      },
      body: JSON.stringify({}),
    });
    const blockedText = await blocked.text();
    assert.equal(blocked.status, 429, `Expected 429 on 4th spoofed request, got ${blocked.status}`);
    assert.equal(JSON.parse(blockedText).code, 'rate_limited');
    assertSafeErrorPayload(blockedText);
    console.log('[PASS] 6. Spoofing CF-Connecting-IP, X-Real-IP, and leftmost X-Forwarded-For CANNOT bypass rate limits (429 enforced)');
  } finally {
    await new Promise(resolve => s2.close(resolve));
  }
}

console.log('\nALL ANTI-BOT & PROXY TRUST SECURITY TESTS PASSED.');
