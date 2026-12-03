import { env } from '../config/env.js';
import { getSupabaseServer } from '../lib/supabase.js';
import { UserFacingError } from '../lib/errors.js';
import {
  DEFAULT_SHOP_HOURS,
  normalizeShopHours,
  validateShopHours,
  type ShopOperatingHours,
} from '../lib/shop.js';

const SHOP_HOURS_KNOWLEDGE_KEY = 'shop_operating_hours';
const SHOP_HOURS_CACHE_TTL_MS = 15_000;

let _hoursCache: { data: ShopOperatingHours; expiresAt: number } | null = null;
let _hoursInFlight: Promise<ShopOperatingHours> | null = null;
const _invalidators: Array<() => void> = [];

export function registerShopHoursInvalidator(fn: () => void): void {
  if (!_invalidators.includes(fn)) {
    _invalidators.push(fn);
  }
}

export function invalidateShopHoursCache(): void {
  _hoursCache = null;
  _hoursInFlight = null;
  for (const fn of _invalidators) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function clearShopHoursCacheForTesting(): void {
  _hoursCache = null;
  _hoursInFlight = null;
}

async function readShopHoursFromSupabase(): Promise<ShopOperatingHours> {
  try {
    const supabase = getSupabaseServer();
    const { data, error } = await supabase
      .from('restaurant_knowledge')
      .select('content')
      .eq('title', SHOP_HOURS_KNOWLEDGE_KEY)
      .maybeSingle();

    if (error) {
      console.error('[shopSettings] read error:', error.message);
      return { ...DEFAULT_SHOP_HOURS };
    }

    if (data?.content) {
      try {
        return normalizeShopHours(JSON.parse(data.content));
      } catch {
        return { ...DEFAULT_SHOP_HOURS };
      }
    }
  } catch (err) {
    console.error('[shopSettings] unexpected read error:', err);
  }
  return { ...DEFAULT_SHOP_HOURS };
}

async function writeShopHoursToSupabase(hours: ShopOperatingHours): Promise<ShopOperatingHours> {
  const supabase = getSupabaseServer();
  const payload: ShopOperatingHours = {
    openTime: hours.openTime,
    closeTime: hours.closeTime,
    updatedAt: new Date().toISOString(),
  };
  const payloadStr = JSON.stringify(payload);

  const { data: existing, error: selectErr } = await supabase
    .from('restaurant_knowledge')
    .select('id')
    .eq('title', SHOP_HOURS_KNOWLEDGE_KEY)
    .maybeSingle();

  if (selectErr) throw new Error(selectErr.message);

  if (existing) {
    const { error: updateErr } = await supabase
      .from('restaurant_knowledge')
      .update({ content: payloadStr })
      .eq('id', existing.id);
    if (updateErr) throw new Error(updateErr.message);
  } else {
    const { error: insertErr } = await supabase
      .from('restaurant_knowledge')
      .insert({ title: SHOP_HOURS_KNOWLEDGE_KEY, content: payloadStr });
    if (insertErr) throw new Error(insertErr.message);
  }

  invalidateShopHoursCache();
  _hoursCache = { data: payload, expiresAt: Date.now() + SHOP_HOURS_CACHE_TTL_MS };
  return payload;
}

export async function getConfiguredShopHours(): Promise<ShopOperatingHours> {
  const now = Date.now();
  if (_hoursCache && now < _hoursCache.expiresAt) {
    return _hoursCache.data;
  }
  if (_hoursInFlight) {
    return _hoursInFlight;
  }
  _hoursInFlight = (async () => {
    const data = await readShopHoursFromSupabase();
    _hoursCache = { data, expiresAt: Date.now() + SHOP_HOURS_CACHE_TTL_MS };
    return data;
  })().finally(() => {
    _hoursInFlight = null;
  });
  return _hoursInFlight;
}

export async function saveShopHours(openTime: unknown, closeTime: unknown): Promise<ShopOperatingHours> {
  const check = validateShopHours(openTime, closeTime);
  if (!check.ok) {
    throw new UserFacingError(check.error, 'validation');
  }
  return writeShopHoursToSupabase(check.value);
}

export async function resetShopHours(): Promise<ShopOperatingHours> {
  return writeShopHoursToSupabase({ ...DEFAULT_SHOP_HOURS });
}

export function resolveEffectiveNow(): Date {
  if (!env.isProduction && process.env.SHOP_NOW_OVERRIDE) {
    const d = new Date(process.env.SHOP_NOW_OVERRIDE);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}
