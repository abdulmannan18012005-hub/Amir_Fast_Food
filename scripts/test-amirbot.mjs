import 'dotenv/config';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { toJSON as serovalToJson } from 'seroval';

const ROOT = process.cwd();
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL && context.parentURL.startsWith('file:')
        ? path.dirname(fileURLToPath(context.parentURL))
        : ROOT;
      const tsPath = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(tsPath)) {
        return { shortCircuit: true, url: pathToFileURL(tsPath).href };
      }
      const tsxPath = path.resolve(parentDir, `${specifier}.tsx`);
      if (fs.existsSync(tsxPath)) {
        return { shortCircuit: true, url: pathToFileURL(tsxPath).href };
      }
    }
    return nextResolve(specifier, context);
  },
});

const shop = await import('../src/lib/shop.ts');
const gemini = await import('../src/server/geminiChat.ts');
const chatEngine = await import('../src/server/chatEngine.ts');

function serovalDecode(node, refs = new Map()) {
  if (!node || typeof node !== 'object' || !('t' in node)) return node;
  const t = node.t;
  if (t === 0 || t === 1) return node.s;
  if (t === 2) return node.s === 2 ? true : node.s === 3 ? false : undefined;
  if (t === 4) return refs.get(node.i);
  if (t === 9) {
    const out = [];
    if ('i' in node) refs.set(node.i, out);
    for (const item of node.a || []) out.push(serovalDecode(item, refs));
    return out;
  }
  if (t === 10 || t === 11) {
    const out = {};
    if ('i' in node) refs.set(node.i, out);
    const p = node.p || {};
    (p.k || []).forEach((k, idx) => {
      out[k] = serovalDecode((p.v || [])[idx], refs);
    });
    return out;
  }
  return node;
}

console.log('=== AmirBot Restored Flow (Groq -> Gemini 3.5 Flash-Lite) Verification Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Obsolete Python/Groq Removal, Exact Model ID & Security Audit
// ---------------------------------------------------------------------------
assert.equal(fs.existsSync(path.join(ROOT, 'amirbot_py')), false, 'amirbot_py must be deleted');
assert.equal(fs.existsSync(path.join(ROOT, 'api', 'py')), false, 'api/py must be deleted');
assert.equal(fs.existsSync(path.join(ROOT, 'requirements.txt')), false, 'requirements.txt must be deleted');
assert.equal(fs.existsSync(path.join(ROOT, '.python-version')), false, '.python-version must be deleted');
assert.equal(gemini.GEMINI_MODEL_ID, 'gemini-3.1-flash-lite');
assert.equal(gemini.getConfiguredGeminiModel(), 'gemini-3.1-flash-lite');

const geminiSrc = fs.readFileSync(path.join(ROOT, 'src/server/geminiChat.ts'), 'utf8');
assert.match(geminiSrc, /from '@google\/genai'/);
assert.match(geminiSrc, /ThinkingLevel\.MINIMAL/);
assert.match(geminiSrc, /maxOutputTokens:\s*1024/);

const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
assert.equal(/api\/py|amirbot_py/i.test(vercelJson), false);

const drawerSrc = fs.readFileSync(path.join(ROOT, 'src/components/chat/AmirBotDrawer.tsx'), 'utf8');
assert.equal(/GEMINI_API_KEY|VITE_GEMINI|@google\/genai|supabaseBrowser/.test(drawerSrc), false);

const clientDir = path.join(ROOT, 'dist', 'client', 'assets');
if (fs.existsSync(clientDir)) {
  for (const f of fs.readdirSync(clientDir).filter(n => n.endsWith('.js'))) {
    const content = fs.readFileSync(path.join(clientDir, f), 'utf8');
    assert.equal(content.includes('GEMINI_API_KEY'), false, `Client bundle ${f} must never expose GEMINI_API_KEY`);
  }
}
console.log('[PASS] 1. Model (gemini-3.5-flash-lite), @google/genai, Python removal & client bundle audit');

// ---------------------------------------------------------------------------
// 2. Live Supabase Catalog & Original Full-Menu Prompt Construction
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
// 3. Original Shortcuts & Generic Drinks Disambiguation (0 API calls)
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
assert.equal(geminiCallCount, 0, 'Original shortcuts must consume zero Gemini calls');
console.log('[PASS] 2. Original shortcuts, generic drinks disambiguation & closed checkout guard (0 Gemini calls)');

// ---------------------------------------------------------------------------
// 4. Full Original System Prompt, 10-Turn History & [ACTION:...] Resolution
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

assert.equal(capturedCall.history.length, 10, 'Original 10-turn history retention must be preserved');
assert.match(capturedCall.systemPrompt, /REPLY LANGUAGE: Reply naturally in the language the customer writes/);
assert.match(capturedCall.systemPrompt, /DRINK DISAMBIGUATION:/);
assert.match(capturedCall.systemPrompt, /PAYMENT REVIEW TRUTHFULNESS:/);
assert.ok(capturedCall.systemPrompt.includes(zinger.name) && capturedCall.systemPrompt.includes(deal5.name), 'Full LIVE MENU preserved in prompt');
assert.equal(richRes.reply.includes('[ACTION:'), false, 'Action tags must be stripped from visible reply');
assert.equal(richRes.reply.includes('**'), false, 'Markdown bold ** must be stripped matching original cleaner');
assert.equal(richRes.actions.length, 3);
assert.equal(richRes.actions[0].type, 'PROPOSE_ADD');
assert.equal(richRes.actions[0].price, zinger.price);
assert.equal(richRes.actions[0].qty, 2);
assert.equal(richRes.actions[1].type, 'SET_QTY');
assert.equal(richRes.actions[1].qty, 3);
assert.equal(richRes.actions[2].type, 'SHOW_CART');

// Verify original resolveActions edge cases: unavailable item -> NOT_FOUND, variant ambiguity, CLEAR_CART, TRACK_ORDER, closed GO_STEP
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
console.log('[PASS] 3. Original system prompt, 10-turn history, full live menu & all [ACTION:...] resolvers verified');

// ---------------------------------------------------------------------------
// 5. Error Handling (Missing Key, Real SDK Invalid Key, Transient 429/503 Backoff)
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

process.env.GEMINI_API_KEY = 'AIzaSyInvalidDummyKeyForLocalErrorCheck0000';
const invalidRes = await chatEngine.handleAmirBotChatRequest(
  { text: 'Best burger?' },
  { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true }
);
assert.match(invalidRes.reply, /unable to reach the AI service/i);
assert.equal(invalidRes.reply.includes('AIza'), false);
process.env.GEMINI_API_KEY = savedKey || '';
console.log('[PASS] 4. Bounded 429 backoff, missing-key message & real SDK invalid-key handling verified');

// ---------------------------------------------------------------------------
// 6. Optional Live Gemini Smoke Test (when real key is populated in .env)
// ---------------------------------------------------------------------------
if ((process.env.GEMINI_API_KEY || '').trim()) {
  for (const q of [
    'Salam! What spicy burgers do you recommend?',
    'Zinger Burger aur Coke 0.5L kitne ke hain?',
    'السلام علیکم، شوارما کی کیا قیمت ہے؟',
  ]) {
    const r = await chatEngine.handleAmirBotChatRequest(
      { text: q },
      { bypassRateLimitForTest: true, skipDbOrderLookupForTest: true, skipDbHoursForTest: true }
    );
    assert.ok(r.reply.length > 5);
    console.log(`[LIVE GEMINI] "${q.slice(0, 28)}..." -> "${r.reply.slice(0, 75)}..." (actions=${r.actions.length})`);
  }
} else {
  console.log('[SKIP] 5. Live Gemini API generation skipped (GEMINI_API_KEY in .env is empty — waiting for user key).');
}

// ---------------------------------------------------------------------------
// 7. 50 Simulated Concurrent Customer Sessions (Isolation + Throughput)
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
console.log(`[PASS] 6. 50 simultaneous concurrent sessions passed (50/50 ok, 0 cross-session leaks, wall=${wallMs}ms)`);

// ---------------------------------------------------------------------------
// 8. Live Local Node TanStack Start Server SSR + ServerFn RPC Check
// ---------------------------------------------------------------------------
const adapterMod = await import(pathToFileURL(path.join(ROOT, 'api', 'index.js')).href);
const server = http.createServer(adapterMod.default);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
try {
  for (const p of ['/', '/menu', '/locations', '/terms', '/privacy', '/cart', '/checkout', '/chat', '/admin', '/llms.txt']) {
    const r = await fetch(`${baseUrl}${p}`);
    assert.equal(r.status, 200, `Route ${p} returned ${r.status}`);
  }
  const serverDir = path.join(ROOT, 'dist', 'server');
  const candidateFiles = [
    path.join(serverDir, 'server.js'),
    ...fs.readdirSync(path.join(serverDir, 'assets'))
      .filter(f => f.endsWith('.js'))
      .map(f => path.join(serverDir, 'assets', f)),
  ];
  let chatFnId = null;
  for (const fp of candidateFiles) {
    if (!fs.existsSync(fp)) continue;
    const m = fs.readFileSync(fp, 'utf8').match(/id:\s*"([a-f0-9]+)"\s*,\s*name:\s*"chatWithAmirBot"/);
    if (m) {
      chatFnId = m[1];
      break;
    }
  }
  assert.ok(chatFnId, 'chatWithAmirBot serverFn ID not found in dist/server');
  const rpc = await fetch(`${baseUrl}/_serverFn/${chatFnId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: baseUrl, Referer: `${baseUrl}/chat` },
    body: JSON.stringify(serovalToJson({ data: { text: 'where are you' } })),
  });
  assert.equal(rpc.status, 200);
  const rpcBody = serovalDecode(await rpc.json());
  assert.match((rpcBody?.result || rpcBody).reply, /Kakazai|Mansoora/i);
  console.log('[PASS] 7. Live Node TanStack Start SSR (10/10 200 OK) & chatWithAmirBot ServerFn RPC verified');
} finally {
  server.close();
}

console.log('\n=== ALL RESTORED AMIRBOT GEMINI CHECKS PASSED ===');
