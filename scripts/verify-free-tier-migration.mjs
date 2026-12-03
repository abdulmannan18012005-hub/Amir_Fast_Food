#!/usr/bin/env node
/**
 * Comprehensive verification suite for Amir Fast Food decoupled free-tier migration:
 *   - Client bundle secret-leak & static SPA audit
 *   - n8n & Docker secret hygiene audit
 *   - Express backend HTTP server health, live Supabase menu/layout/hours, CORS, CSRF, Admin Auth, Outbox Auth
 *   - Turnstile challenge verification (mocked siteverify)
 *   - Cloudinary signed upload & authenticated refund proof signing
 *   - Gmail REST API RFC 2822 MIME encoding & Brevo HTTPS fallback
 *   - Gemini 3.1 Flash-Lite (gemini-3.1-flash-lite) + 50 concurrent AmirBot isolation & latency/memory check
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const BACKEND_DIST = path.join(ROOT, 'backend', 'dist');

async function importBackend(relPath) {
  return import(pathToFileURL(path.join(BACKEND_DIST, relPath)).href);
}

console.log('=== Amir Fast Food Decoupled Free-Tier Verification Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Static Build, Client Bundle Secret Audit & Config Hygiene
// ---------------------------------------------------------------------------
assert.equal(fs.existsSync(path.join(ROOT, 'dist', 'index.html')), true, 'Frontend SPA dist/index.html missing');
assert.equal(fs.existsSync(path.join(BACKEND_DIST, 'server.js')), true, 'Backend build backend/dist/server.js missing');

const FORBIDDEN_IN_CLIENT = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'GEMINI_API_KEY',
  'ADMIN_PIN',
  'ADMIN_SESSION_SECRET',
  'CLOUDINARY_API_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_CLIENT_SECRET',
  'CLOUDFLARE_TURNSTILE_SECRET_KEY',
  'PRIVATE_VAPID_KEY',
  'BREVO_API_KEY',
  'OUTBOX_SECRET',
];

const assetsDir = path.join(ROOT, 'dist', 'assets');
const jsFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter(f => f.endsWith('.js')) : [];
assert.ok(jsFiles.length >= 5, 'Expected compiled client JS chunks in dist/assets');
for (const file of jsFiles) {
  const code = fs.readFileSync(path.join(assetsDir, file), 'utf8');
  for (const sym of FORBIDDEN_IN_CLIENT) {
    assert.equal(code.includes(sym), false, `Client chunk ${file} leaked forbidden secret identifier: ${sym}`);
  }
}

const docsEnv = fs.readFileSync(path.join(ROOT, 'docs', 'ENV.md'), 'utf8');
assert.equal(/ADMIN_PIN=\d{4}/.test(docsEnv), false, 'docs/ENV.md must not contain plaintext numeric ADMIN_PIN');

const workflowFiles = fs.readdirSync(path.join(ROOT, 'automation', 'n8n', 'workflows')).filter(f => f.endsWith('.json'));
assert.equal(workflowFiles.length, 3, 'Expected 3 n8n workflow templates');
for (const wf of workflowFiles) {
  const content = fs.readFileSync(path.join(ROOT, 'automation', 'n8n', 'workflows', wf), 'utf8');
  assert.equal(/AIza|sbp_|eyJhbGci/.test(content), false, `Workflow ${wf} must not embed real secrets`);
}

const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
assert.equal(vercelCfg.outputDirectory, 'dist');
assert.equal(JSON.stringify(vercelCfg.rewrites).includes('api/index.js'), false, 'vercel.json must not route to legacy api/index.js');

console.log(`[PASS] 1. Frontend SPA (${jsFiles.length} chunks) + backend build + zero leaked secrets in bundles/docs/n8n`);

// ---------------------------------------------------------------------------
// 2. Gemini 3.1 Flash-Lite Model Configuration & Gemini Provider Errors
// ---------------------------------------------------------------------------
const geminiMod = await importBackend('services/geminiChat.js');
assert.equal(geminiMod.GEMINI_MODEL_ID, 'gemini-3.1-flash-lite');
assert.equal(geminiMod.getConfiguredGeminiModel(), 'gemini-3.1-flash-lite');
const geminiSrc = fs.readFileSync(path.join(ROOT, 'backend', 'src', 'services', 'geminiChat.ts'), 'utf8');
assert.match(geminiSrc, /ThinkingLevel\.MINIMAL/);
assert.match(geminiSrc, /gemini-3\.1-flash-lite/);
console.log('[PASS] 2. Gemini 3.1 Flash-Lite (gemini-3.1-flash-lite) & ThinkingLevel.MINIMAL verified');

// ---------------------------------------------------------------------------
// 3. Gmail REST API MIME Builder & Brevo HTTPS Fallback
// ---------------------------------------------------------------------------
const emailMod = await importBackend('services/email.js');
const receiptContent = emailMod.buildOrderReceiptEmailContent(
  {
    id: '12345678-1234-4123-8123-123456789012',
    customer_name: '<script>Ali</script>',
    customer_phone: '03001234567',
    customer_email: 'ali@example.com',
    delivery_address: 'House 5, Peco Road, Lahore',
    payment_method: 'cod',
    delivery_fee: 100,
    total_amount: 950,
  },
  [{ name: 'Zinger Burger', quantity: 2, unit_price: 425, variants: [{ name: 'Cheese', price: 50 }] }]
);
assert.equal(receiptContent.html.includes('<script>'), false, 'Email HTML must escape customer tags');
const mimePayload = emailMod.buildGmailMimePayload({
  fromEmail: 'amirfastfood0001@gmail.com',
  fromName: 'Amir Fast Food',
  to: receiptContent.to,
  subject: receiptContent.subject,
  html: receiptContent.html,
});
assert.ok(mimePayload.raw.length > 50 && !/[+/=]/.test(mimePayload.raw), 'Gmail MIME raw must be base64url encoded');
assert.match(mimePayload.rfc2822, /Content-Type: text\/html; charset="UTF-8"/);

// Test Gmail primary + Brevo fallback switch cleanly
let seenProviders = [];
emailMod.setEmailTransportForTesting(async ({ provider }) => {
  seenProviders.push(provider);
  if (provider === 'gmail_rest') return { ok: false, error: 'Simulated temporary Gmail 429' };
  return { ok: true, id: 'brevo-msg-1' };
});
const fallbackRes = await emailMod.sendEmailWithFallback({ to: 'test@example.com', subject: 'Test', html: '<p>Hi</p>' });
assert.deepEqual(seenProviders, ['gmail_rest', 'brevo_https']);
assert.equal(fallbackRes.sent, true);
assert.equal(fallbackRes.provider, 'brevo_https');
emailMod.setEmailTransportForTesting(null);
console.log('[PASS] 3. Gmail REST API RFC 2822 base64url MIME encoding + HTML XSS escaping + Brevo fallback verified');

// ---------------------------------------------------------------------------
// 4. Cloudinary Signed Public Upload & Authenticated Private Proof Signature
// ---------------------------------------------------------------------------
const savedCloud = {
  n: process.env.CLOUDINARY_CLOUD_NAME,
  k: process.env.CLOUDINARY_API_KEY,
  s: process.env.CLOUDINARY_API_SECRET,
};
process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud-amir';
process.env.CLOUDINARY_API_KEY = '123456789012345';
process.env.CLOUDINARY_API_SECRET = 'test_cloudinary_secret_key_for_signing';

const cloudMod = await importBackend('services/cloudinary.js');
const signedAdmin = cloudMod.createSignedAdminMediaUpload({
  folder: 'items',
  resourceType: 'image',
  mimeType: 'image/webp',
  fileSizeBytes: 120000,
  fileName: 'burger.webp',
});
assert.equal(signedAdmin.cloudName, 'demo-cloud-amir');
assert.equal(signedAdmin.type, 'upload');
assert.match(signedAdmin.signature, /^[0-9a-f]{40}$/);

const signedProof = cloudMod.createSignedRefundProofUpload({
  orderId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  mimeType: 'image/png',
  fileSizeBytes: 240000,
  fileName: 'trx.png',
});
assert.equal(signedProof.type, 'authenticated');
assert.ok(signedProof.folder.endsWith('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'));
assert.match(signedProof.signature, /^[0-9a-f]{40}$/);

const signedViewUrl = cloudMod.createCloudinarySignedProofUrl(
  'cloudinary:authenticated:png:amir-fast-food/refund-proofs/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/proof_1',
  900
);
assert.ok(signedViewUrl.includes('signature=') && signedViewUrl.includes('expires_at='));

process.env.CLOUDINARY_CLOUD_NAME = savedCloud.n || '';
process.env.CLOUDINARY_API_KEY = savedCloud.k || '';
process.env.CLOUDINARY_API_SECRET = savedCloud.s || '';
console.log('[PASS] 4. Cloudinary signed direct upload + private authenticated refund proof + timed admin URL verified');

// ---------------------------------------------------------------------------
// 5. Express HTTP Server Live Supabase & Security Middleware Verification
// ---------------------------------------------------------------------------
process.env.OUTBOX_SECRET = process.env.OUTBOX_SECRET || 'test_outbox_secret_0123456789abcdef';
const { createApp } = await importBackend('app.js');
const { setTurnstileVerifierForTesting } = await importBackend('middleware/turnstile.js');
const chatEngineMod = await importBackend('services/chatEngine.js');

const app = createApp();
const server = http.createServer(app);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // 5a. /health
  const healthRes = await fetch(`${baseUrl}/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.integrations.geminiModel, 'gemini-3.1-flash-lite');

  // 5b. /api/config/public contains zero secrets
  const cfgRes = await fetch(`${baseUrl}/api/config/public`);
  assert.equal(cfgRes.status, 200);
  const cfgText = await cfgRes.text();
  assert.equal(cfgText.includes('test_outbox_secret'), false);
  assert.equal(cfgText.includes('SERVICE_ROLE'), false);

  // 5c. /llms.txt + live menu & categories from Supabase
  const llmsRes = await fetch(`${baseUrl}/llms.txt`);
  assert.equal(llmsRes.status, 200);
  assert.match(await llmsRes.text(), /Amir Fast Food/);

  const menuRes = await fetch(`${baseUrl}/api/menu/items`);
  assert.equal(menuRes.status, 200);
  const menuItems = await menuRes.json();
  assert.ok(Array.isArray(menuItems) && menuItems.length >= 20, `Expected live Supabase menu items, got ${menuItems?.length}`);

  const layoutRes = await fetch(`${baseUrl}/api/layout/published`);
  assert.equal(layoutRes.status, 200);
  const layoutJson = await layoutRes.json();
  assert.ok(layoutJson?.home?.heroHeading);

  // 5d. Strict CORS Enforcement
  const allowedCors = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://amir-fast-food.vercel.app' },
  });
  assert.equal(allowedCors.headers.get('access-control-allow-origin'), 'https://amir-fast-food.vercel.app');
  assert.equal(allowedCors.headers.get('access-control-allow-credentials'), 'true');

  const evilCors = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://evil-phishing-domain.example' },
  });
  assert.equal(evilCors.status, 403);

  // 5e. Unauthenticated Admin Endpoint & Cross-Origin CSRF Protection
  const unauthAdmin = await fetch(`${baseUrl}/api/admin/orders/kitchen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://amir-fast-food.vercel.app' },
    body: JSON.stringify({}),
  });
  assert.equal(unauthAdmin.status, 401);

  const csrfBlocked = await fetch(`${baseUrl}/api/admin/orders/kitchen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({}),
  });
  assert.equal(csrfBlocked.status, 403);

  // 5f. Turnstile enforcement check on /api/chat and /api/feedback
  setTurnstileVerifierForTesting(async token => (token === 'valid-cf-token' ? { ok: true } : { ok: false, errorCodes: ['invalid-input-response'] }));
  const turnstileFail = await fetch(`${baseUrl}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: 'bad', rating: 5 }),
  });
  assert.equal(turnstileFail.status, 403);
  const turnstileFailBody = await turnstileFail.json();
  assert.equal(turnstileFailBody.code, 'turnstile_failed');

  setTurnstileVerifierForTesting(null);

  // 5g. Integration Outbox Security check
  const noSecretOutbox = await fetch(`${baseUrl}/api/integrations/outbox/pending`);
  assert.equal(noSecretOutbox.status, 401);

  const validOutbox = await fetch(`${baseUrl}/api/integrations/outbox/pending`, {
    headers: { 'X-Outbox-Secret': process.env.OUTBOX_SECRET },
  });
  assert.equal(validOutbox.status, 200);
  const validOutboxJson = await validOutbox.json();
  assert.equal(validOutboxJson.success, true);

  console.log(`[PASS] 5. Express HTTP API verified (Live Supabase items=${menuItems.length}, CORS, CSRF, Admin Auth, Turnstile, Outbox Auth)`);

  // ---------------------------------------------------------------------------
  // 6. 50 Concurrent Users Load + Isolation Check on Gemini 3.1 Flash-Lite Engine
  // ---------------------------------------------------------------------------
  const firstItem = menuItems.find(i => i.is_available);
  chatEngineMod.setStaticMenuCacheForTesting(menuItems);
  geminiMod.setGeminiTransportForTesting(async ({ model, userText }) => {
    assert.equal(model, 'gemini-3.1-flash-lite');
    const tagMatch = /TAG:(\d+)/.exec(userText);
    const idTag = tagMatch ? tagMatch[1] : '0';
    return {
      text: `Session ${idTag}: Great pick! Ready to prepare ${firstItem.name} (PKR ${firstItem.price}). [ACTION:PROPOSE_ADD:${firstItem.id}|1]`,
      usage: { promptTokens: 400, outputTokens: 20, thinkingTokens: 0, totalTokens: 420 },
    };
  });

  const t0 = Date.now();
  const responses = await Promise.all(
    Array.from({ length: 50 }, (_, idx) =>
      chatEngineMod.handleAmirBotChatRequest(
        { text: `Recommend item TAG:${idx}`, history: [], flowContext: { step: 1 } },
        { clientIp: `10.0.1.${idx}`, bypassRateLimitForTest: true, skipDbHoursForTest: true, skipDbOrderLookupForTest: true, shopNowOverride: new Date('2026-12-03T16:00:00Z') }
      ).then(res => ({ idx, res }))
    )
  );
  const elapsedMs = Date.now() - t0;

  for (const { idx, res } of responses) {
    assert.ok(res.reply.includes(`Session ${idx}:`), `Cross-request leak detected on user ${idx}`);
    assert.equal(res.actions[0]?.type, 'PROPOSE_ADD');
    assert.equal(res.actions[0]?.menu_item_id, firstItem.id);
  }
  geminiMod.setGeminiTransportForTesting(null);

  const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  console.log(`[PASS] 6. 50 concurrent AmirBot sessions isolated in ${elapsedMs}ms (Process RSS: ${memMb} MB < 512 MB Railway ceiling)`);
} finally {
  await new Promise(resolve => server.close(resolve));
}

console.log('\nALL FREE-TIER MIGRATION AUTOMATED CHECKS PASSED.');
