#!/usr/bin/env node
import assert from 'node:assert/strict';

const baseUrl = (process.env.BACKEND_URL || 'https://amirfastfood-production.up.railway.app').replace(/\/+$/, '');

async function runBackendSmoke() {
  console.log(`=== Amir Fast Food Backend Read-Only Smoke Test (${baseUrl}) ===`);

  const healthRes = await fetch(`${baseUrl}/health`);
  assert.equal(healthRes.status, 200, `/health returned HTTP ${healthRes.status}`);
  const healthJson = await healthRes.json();
  assert.equal(healthJson?.ok, true, '/health JSON did not return ok=true');
  console.log('[PASS] GET /health -> 200 OK');

  const hoursRes = await fetch(`${baseUrl}/api/shop/hours`);
  assert.equal(hoursRes.status, 200, `/api/shop/hours returned HTTP ${hoursRes.status}`);
  const hoursJson = await hoursRes.json();
  assert.ok(hoursJson?.openTime && hoursJson?.closeTime, '/api/shop/hours missing openTime/closeTime');
  console.log(`[PASS] GET /api/shop/hours -> 200 OK (${hoursJson.openTime} - ${hoursJson.closeTime})`);

  const catsRes = await fetch(`${baseUrl}/api/menu/categories`);
  assert.equal(catsRes.status, 200, `/api/menu/categories returned HTTP ${catsRes.status}`);
  const catsJson = await catsRes.json();
  assert.ok(Array.isArray(catsJson) && catsJson.length >= 1, '/api/menu/categories returned empty list');
  console.log(`[PASS] GET /api/menu/categories -> 200 OK (${catsJson.length} categories)`);

  console.log('ALL BACKEND READ-ONLY SMOKE CHECKS PASSED.');
}

runBackendSmoke().catch((err) => {
  console.error('Backend smoke test failed:', err?.message || err);
  process.exit(1);
});
