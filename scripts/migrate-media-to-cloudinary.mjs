#!/usr/bin/env node
/**
 * Migrates public remote menu, category, highlight, and layout images to Cloudinary Free
 * and updates Supabase URLs cleanly. Preserves local same-origin PWA icons & hero assets.
 *
 * Usage:
 *   node scripts/migrate-media-to-cloudinary.mjs            (dry-run preview)
 *   node scripts/migrate-media-to-cloudinary.mjs --apply    (uploads & updates Supabase)
 */
import 'dotenv/config';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { v2: cloudinary } = require('cloudinary');
const { createClient } = require('@supabase/supabase-js');

const APPLY = process.argv.includes('--apply');
const SUPA_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const SUPA_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const CLOUD_KEY = (process.env.CLOUDINARY_API_KEY || '').trim();
const CLOUD_SECRET = (process.env.CLOUDINARY_API_SECRET || '').trim();

if (!SUPA_URL || !SUPA_KEY) {
  console.error('Missing SUPABASE_URL/VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

if (!CLOUD_NAME || !CLOUD_KEY || !CLOUD_SECRET) {
  console.error('Missing Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).');
  process.exit(1);
}

cloudinary.config({ cloud_name: CLOUD_NAME, api_key: CLOUD_KEY, api_secret: CLOUD_SECRET, secure: true });
const supabase = createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: false } });

function needsMigration(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false; // keeps local /icons/*, /placeholder.webp, /hero.webp same-origin
  if (trimmed.includes(`res.cloudinary.com/${CLOUD_NAME}/`)) return false;
  return true;
}

const uploadedCache = new Map();

async function migrateUrl(url, folder, hint) {
  if (!needsMigration(url)) return url;
  if (uploadedCache.has(url)) return uploadedCache.get(url);

  if (!APPLY) {
    console.log(`[DRY-RUN] Would migrate (${folder}/${hint}): ${url}`);
    return url;
  }

  const res = await cloudinary.uploader.upload(url, {
    folder: `amir-fast-food/${folder}`,
    public_id: hint.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60),
    resource_type: 'image',
    type: 'upload',
    overwrite: true,
  });
  uploadedCache.set(url, res.secure_url);
  console.log(`[MIGRATED] ${folder}/${hint} -> ${res.secure_url}`);
  return res.secure_url;
}

async function run() {
  console.log(`=== Cloudinary Media Migration (${APPLY ? 'APPLY MODE' : 'DRY-RUN'}) ===`);

  // 1. Menu Items
  const { data: items, error: itemsErr } = await supabase.from('menu_items').select('id, name, image_url');
  if (itemsErr) throw itemsErr;
  for (const item of items || []) {
    if (needsMigration(item.image_url)) {
      const nextUrl = await migrateUrl(item.image_url, 'items', `item_${item.id}`);
      if (APPLY && nextUrl !== item.image_url) {
        await supabase.from('menu_items').update({ image_url: nextUrl }).eq('id', item.id);
      }
    }
  }

  // 2. Category Images & Highlights in restaurant_knowledge
  const { data: rkRows } = await supabase
    .from('restaurant_knowledge')
    .select('id, title, content')
    .in('title', ['category_images', 'highlight_images', 'highlights']);

  for (const row of rkRows || []) {
    try {
      const parsed = JSON.parse(row.content);
      let changed = false;
      if (row.title === 'highlights' && Array.isArray(parsed)) {
        for (const h of parsed) {
          if (needsMigration(h.image_url)) {
            const next = await migrateUrl(h.image_url, 'highlights', h.id || 'hl');
            if (APPLY && next !== h.image_url) {
              h.image_url = next;
              changed = true;
            }
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (needsMigration(v)) {
            const folder = row.title.startsWith('category') ? 'categories' : 'highlights';
            const next = await migrateUrl(v, folder, k);
            if (APPLY && next !== v) {
              parsed[k] = next;
              changed = true;
            }
          }
        }
      }
      if (APPLY && changed) {
        await supabase.from('restaurant_knowledge').update({ content: JSON.stringify(parsed) }).eq('id', row.id);
      }
    } catch {}
  }

  // 3. Layout Content
  const { data: layout } = await supabase.from('site_layout_content').select('*').eq('id', 'main').maybeSingle();
  if (layout) {
    let layoutChanged = false;
    for (const col of ['draft_content', 'published_content']) {
      const c = layout[col];
      if (!c) continue;
      for (const [label, getter, setter] of [
        ['hero', () => c?.home?.heroImageUrl, v => { if (c.home) c.home.heroImageUrl = v; }],
        ['header_logo', () => c?.header?.logoImageUrl, v => { if (c.header) c.header.logoImageUrl = v; }],
        ['footer_logo', () => c?.footer?.brand?.logoImageUrl, v => { if (c.footer?.brand) c.footer.brand.logoImageUrl = v; }],
      ]) {
        const cur = getter();
        if (needsMigration(cur)) {
          const next = await migrateUrl(cur, 'layout', `${col}_${label}`);
          if (APPLY && next !== cur) {
            setter(next);
            layoutChanged = true;
          }
        }
      }
    }
    if (APPLY && layoutChanged) {
      await supabase
        .from('site_layout_content')
        .update({ draft_content: layout.draft_content, published_content: layout.published_content })
        .eq('id', 'main');
    }
  }

  console.log('Done.');
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
