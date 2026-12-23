#!/usr/bin/env node
/**
 * AmirBot Gemini 3.1 Flash-Lite Verification Suite (Express Backend)
 * Runs against compiled backend/dist/* modules without touching production orders or sending external messages.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = process.cwd();
const BACKEND_DIST = path.join(ROOT, 'backend', 'dist');

async function importBackend(relPath) {
  return import(pathToFileURL(path.join(BACKEND_DIST, relPath)).href);
}

console.log('=== AmirBot (Gemini 3.1 Flash-Lite + Express Backend) Verification Suite ===\n');

const shop = await importBackend('lib/shop.js');
const gemini = await importBackend('services/geminiChat.js');
const chatEngine = await importBackend('services/chatEngine.js');
const { createApp } = await importBackend('app.js');

// ---------------------------------------------------------------------------
// 1. Model ID, SDK, Security Hygiene & Client Bundle Audit
// ---------------------------------------------------------------------------
assert.equal(fs.existsSync(path.join(ROOT, 'amirbot_py')), false, 'amirbot_py must be deleted');
assert.equal(fs.existsSync(path.join(ROOT, 'src', 'server')), false, 'Legacy src/server must be removed');
assert.equal(fs.existsSync(path.join(ROOT, 'api', 'index.js')), false, 'Legacy api/index.js must be removed');
assert.equal(gemini.GEMINI_MODEL_ID, 'gemini-3.1-flash-lite');
assert.equal(gemini.getConfiguredGeminiModel(), 'gemini-3.1-flash-lite');

const geminiSrc = fs.readFileSync(path.join(ROOT, 'backend', 'src', 'services', 'geminiChat.ts'), 'utf8');
assert.match(geminiSrc, /from '@google\/genai'/);
assert.match(geminiSrc, /ThinkingLevel\.MINIMAL/);
assert.match(geminiSrc, /maxOutputTokens:\s*1024/);

const drawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'chat', 'AmirBotDrawer.tsx'), 'utf8');
assert.equal(/GEMINI_API_KEY|VITE_GEMINI|@google\/genai|supabaseBrowser/.test(drawerSrc), false);

const clientDir = path.join(ROOT, 'dist', 'assets');
if (fs.existsSync(clientDir)) {
  for (const f of fs.readdirSync(clientDir).filter(n => n.endsWith('.js'))) {
    const content = fs.readFileSync(path.join(clientDir, f), 'utf8');
    assert.equal(content.includes('GEMINI_API_KEY'), false, `Client bundle ${f} must never expose GEMINI_API_KEY`);
  }
}
console.log('[PASS] 1. Model (gemini-3.1-flash-lite), @google/genai, legacy removal & client bundle audit');

// ---------------------------------------------------------------------------
// 2. Live Supabase Catalog & Prompt Construction
// ---------------------------------------------------------------------------
const sb = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY);
const { data: liveMenuRaw } = await sb
  .from('menu_items')
  .select('id, name, price, is_available, category_id, description, variants, image_url');
const liveMenu = liveMenuRaw || [];
assert.ok(liveMenu.length >= 20, `Expected live Supabase catalog, got ${liveMenu.length}`);

const zinger = liveMenu.find(m => m.name.toLowerCase().includes('zinger burger'));
const deal5 = liveMenu.find(m => m.name.toLowerCase() === 'deal 5');
const coke05 = liveMenu.find(m => m.name.toLowerCase() === 'coke 0.5l');
assert.ok(zinger && deal5 && coke05);

const outOfStockDummy = {
  id: '00000000-0000-4000-8000-000000000999',
  name: 'Sold Out Smash',
  price: 700,
  is_available: false,
  category_id: 'cat_burgers',
  variants: [],
  image_url: '/placeholder.webp',
};
chatEngine.setStaticMenuCacheForTesting([...liveMenu, outOfStockDummy]);

// ---------------------------------------------------------------------------
// 3. Shortcuts & Generic Drinks Disambiguation (0 API calls)
// ---------------------------------------------------------------------------
let geminiCallCount = 0;
gemini.setGeminiTransportForTesting(async () => {
  geminiCallCount += 1;
  return { text: 'Mocked reply', usage: { promptTokens: 100, outputTokens: 20, thinkingTokens: 2, totalTokens: 122 } };
});

const openPkt = new Date(Date.UTC(2026, 9, 10, 15, 0, 0)); // 20:00 PKT
const closedPkt = new Date(Date.UTC(2026, 9, 10, 9, 0, 0)); // 14:00 PKT

for (const msg of ['where are you', 'delivery fee', 'terms', 'add a drink', 'cold drinks']) {
  const res = await chatEngine.handleAmirBotChatRequest(
    { text: msg },
    { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true, shopNowOverride: openPkt }
  );
  assert.ok(res.reply.length > 10);
  assert.deepEqual(res.actions, []);
}

const chkOpen = await chatEngine.handleAmirBotChatRequest(
  { text: 'checkout' },
  { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true, shopNowOverride: openPkt }
);
assert.deepEqual(chkOpen.actions, [{ type: 'GO_STEP', step: 2 }]);

const chkClosed = await chatEngine.handleAmirBotChatRequest(
  { text: 'checkout' },
  { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true, shopNowOverride: closedPkt }
);
assert.deepEqual(chkClosed.actions, []);
assert.match(chkClosed.reply, /closed right now/i);
assert.equal(geminiCallCount, 0, 'Shortcuts must consume zero Gemini calls');
console.log('[PASS] 2. Shortcuts, generic drinks disambiguation & closed checkout guard (0 Gemini calls)');

// ---------------------------------------------------------------------------
// 4. System Prompt, 10-Turn History & [ACTION:...] Resolution
// ---------------------------------------------------------------------------
let capturedCall = null;
gemini.setGeminiTransportForTesting(async (params) => {
  capturedCall = params;
  return {
    text: `**Great choice!** I have prepared 2x ${zinger.name} for your confirmation. [ACTION:PROPOSE_ADD:${zinger.id}|2] [ACTION:SET_QTY:${coke05.id}|3] [ACTION:SHOW_CART]`,
    usage: { promptTokens: 1200, outputTokens: 48, thinkingTokens: 5, totalTokens: 1253 },
  };
});

const tenTurnHistory = Array.from({ length: 10 }, (_, i) => ({
  role: i % 2 === 0 ? 'user' : 'assistant',
  content: `Historical turn ${i + 1}`,
}));

const cartNow = [
  { menu_item_id: coke05.id, name: coke05.name, variants: [], quantity: 1 },
];

const richRes = await chatEngine.handleAmirBotChatRequest(
  {
    text: '2 zngr burger aur coke 0.5l 3 kardo please',
    history: tenTurnHistory,
    cartItems: cartNow,
    cartSummary: `1x ${coke05.name} (PKR ${coke05.price})`,
    flowContext: { step: 1, stepName: 'Items & Cart', itemCount: 1, subtotal: coke05.price, shopOpen: true },
  },
  { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true, shopNowOverride: openPkt }
);

assert.equal(capturedCall.history.length, 10, '10-turn history retention must be preserved');
assert.match(capturedCall.systemPrompt, /REPLY LANGUAGE: Reply naturally in the language the customer writes/);
assert.match(capturedCall.systemPrompt, /DRINK DISAMBIGUATION:/);
assert.match(capturedCall.systemPrompt, /PAYMENT REVIEW TRUTHFULNESS:/);
assert.ok(capturedCall.systemPrompt.includes(zinger.name) && capturedCall.systemPrompt.includes(deal5.name));
assert.equal(richRes.reply.includes('[ACTION:'), false);
assert.equal(richRes.reply.includes('**'), false);
assert.equal(richRes.actions.length, 3);
assert.equal(richRes.actions[0].type, 'PROPOSE_ADD');
assert.equal(richRes.actions[0].qty, 2);
assert.equal(richRes.actions[1].type, 'SET_QTY');
assert.equal(richRes.actions[1].qty, 3);
assert.equal(richRes.actions[2].type, 'SHOW_CART');

const openShop = shop.getShopStatus(openPkt);
const closedShop = shop.getShopStatus(closedPkt);
const notFoundRes = chatEngine.resolveActions(`[ACTION:PROPOSE_ADD:${outOfStockDummy.id}|1]`, cartNow, openShop);
assert.equal(notFoundRes.actions[0].type, 'NOT_FOUND');

const multiVarCart = [
  { menu_item_id: deal5.id, name: deal5.name, variants: ['1.5L: Coke'], quantity: 1 },
  { menu_item_id: deal5.id, name: deal5.name, variants: ['1.5L: Sprite'], quantity: 1 },
];
const ambigRemove = chatEngine.resolveActions(`[ACTION:REMOVE_ITEM:${deal5.id}]`, multiVarCart, openShop);
assert.equal(ambigRemove.actions[0].ambiguous, true);

const multiActions = chatEngine.resolveActions('[ACTION:CLEAR_CART] [ACTION:TRACK_ORDER] [ACTION:OPEN_MENU:menu] [ACTION:GO_STEP:2]', multiVarCart, openShop);
assert.deepEqual(multiActions.actions.map(a => a.type), ['CLEAR_CART', 'TRACK_ORDER', 'OPEN_MENU', 'GO_STEP']);

const blockedCheckout = chatEngine.resolveActions('[ACTION:GO_STEP:2]', cartNow, closedShop);
assert.equal(blockedCheckout.actions[0].type, 'INVALID_CART_TARGET');
console.log('[PASS] 3. System prompt, 10-turn history, live menu & [ACTION:...] resolvers verified');

// ---------------------------------------------------------------------------
// 5. Bounded 429 Backoff & Missing-Key Error Handling
// ---------------------------------------------------------------------------
let retryCount = 0;
gemini.setGeminiTransportForTesting(async () => {
  retryCount += 1;
  if (retryCount < 3) {
    const err = new Error('429 RESOURCE_EXHAUSTED');
    err.status = 429;
    throw err;
  }
  return { text: 'Recovered reply after transient 429', usage: { promptTokens: 10, outputTokens: 5, thinkingTokens: 0, totalTokens: 15 } };
});
const recovered = await gemini.callGeminiModel({
  systemPrompt: 'sys',
  history: [],
  userText: 'hi',
  maxRetries: 2,
  baseBackoffMs: 20,
});
assert.equal(retryCount, 3);
assert.equal(recovered.text, 'Recovered reply after transient 429');

gemini.setGeminiTransportForTesting(null);
const savedKey = process.env.GEMINI_API_KEY;
process.env.GEMINI_API_KEY = '';
const missingRes = await chatEngine.handleAmirBotChatRequest(
  { text: 'Best burger?' },
  { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true }
);
assert.match(missingRes.reply, /AI service is not configured/i);
process.env.GEMINI_API_KEY = savedKey || '';
console.log('[PASS] 4. Bounded 429 backoff & missing-key handling verified');

// ---------------------------------------------------------------------------
// 6. 50 Simulated Concurrent Customer Sessions (Isolation + Throughput)
// ---------------------------------------------------------------------------
const availablePool = liveMenu.filter(m => m.is_available).slice(0, 20);
gemini.setGeminiTransportForTesting(async (params) => {
  await new Promise(r => setTimeout(r, 10 + Math.floor(Math.random() * 25)));
  const uidMatch = params.userText.match(/UID=(\S+)/);
  const itemMatch = params.userText.match(/ITEM=([^\s]+)/);
  const target = availablePool.find(x => x.id === itemMatch?.[1]) || availablePool[0];
  return {
    text: `Reply for ${uidMatch?.[1]}: ${target.name} is PKR ${target.price}. [ACTION:PROPOSE_ADD:${target.id}|1]`,
    usage: { promptTokens: 900, outputTokens: 28, thinkingTokens: 2, totalTokens: 930 },
  };
});

const t0 = performance.now();
const loadResults = await Promise.all(
  Array.from({ length: 50 }, async (_, idx) => {
    const item = availablePool[idx % availablePool.length];
    const uid = `U${String(idx).padStart(2, '0')}`;
    const res = await chatEngine.handleAmirBotChatRequest(
      {
        text: `Please add ${item.name} UID=${uid} ITEM=${item.id}`,
        history: [{ role: 'user', content: `Hi from ${uid}` }],
      },
      { clientIp: `198.51.100.${idx + 1}`, bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true, shopNowOverride: openPkt }
    );
    return { idx, uid, item, res };
  })
);
const wallMs = Math.round(performance.now() - t0);
for (const { idx, uid, item, res } of loadResults) {
  assert.ok(res.reply.includes(uid), `Session ${idx} lost UID`);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].menu_item_id, item.id);
  assert.equal(res.actions[0].price, item.price);
}
gemini.setGeminiTransportForTesting(null);
console.log(`[PASS] 5. 50 simultaneous concurrent sessions passed (50/50 ok, 0 leaks, wall=${wallMs}ms)`);

// ---------------------------------------------------------------------------
// 7. Express HTTP Server /api/chat Shortcut Check (0 External Gemini Calls)
// ---------------------------------------------------------------------------
const app = createApp();
const server = http.createServer(app);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
try {
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  const rpc = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://amir-fast-food.vercel.app',
      Referer: 'https://amir-fast-food.vercel.app/chat',
    },
    body: JSON.stringify({ text: 'where are you' }),
  });
  assert.equal(rpc.status, 200);
  const rpcBody = await rpc.json();
  assert.match(rpcBody.reply || '', /Kakazai|Mansoora/i);
  console.log('[PASS] 6. Express /health & /api/chat shortcut verified (200 OK)');
} finally {
  server.close();
}

console.log('\n=== ALL AMIRBOT GEMINI EXPRESS CHECKS PASSED ===');
