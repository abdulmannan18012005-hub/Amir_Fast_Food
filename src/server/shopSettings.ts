import { createServerFn } from '@tanstack/react-start';
import { getSupabaseServer } from '../lib/supabase';
import {
  DEFAULT_SHOP_HOURS,
  normalizeShopHours,
  validateShopHours,
  type ShopOperatingHours,
} from '../lib/shop';
import { requireAdmin } from './auth';
import { toSafeError, UserFacingError } from './errors';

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
        const parsed = JSON.parse(data.content);
        return normalizeShopHours(parsed);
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

  if (selectErr) {
    throw new Error(selectErr.message);
  }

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

  const req = readShopHoursFromSupabase()
    .then((hours) => {
      _hoursCache = { data: hours, expiresAt: Date.now() + SHOP_HOURS_CACHE_TTL_MS };
      return hours;
    })
    .finally(() => {
      if (_hoursInFlight === req) {
        _hoursInFlight = null;
      }
    });

  _hoursInFlight = req;
  return req;
}

export const getPublicShopHoursFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ShopOperatingHours> => {
    return getConfiguredShopHours();
  }
);

export const getAdminShopHoursFn = createServerFn({ method: 'POST' })
  .validator((d?: { token?: string; pin?: string }) => d || {})
  .handler(async ({ data }): Promise<ShopOperatingHours> => {
    try {
      await requireAdmin(data?.token || data?.pin);
      invalidateShopHoursCache();
      return await getConfiguredShopHours();
    } catch (err) {
      throw toSafeError(err);
    }
  });

export const saveShopHoursFn = createServerFn({ method: 'POST' })
  .validator((d: { openTime: string; closeTime: string; token?: string; pin?: string }) => d)
  .handler(async ({ data }): Promise<{ success: boolean; hours: ShopOperatingHours }> => {
    try {
      await requireAdmin(data?.token || data?.pin);
      const check = validateShopHours(data?.openTime, data?.closeTime);
      if (!check.ok) {
        throw new UserFacingError(check.error, 'validation');
      }
      const saved = await writeShopHoursToSupabase(check.value);
      return { success: true, hours: saved };
    } catch (err) {
      throw toSafeError(err);
    }
  });

export const resetShopHoursFn = createServerFn({ method: 'POST' })
  .validator((d?: { token?: string; pin?: string }) => d || {})
  .handler(async ({ data }): Promise<{ success: boolean; hours: ShopOperatingHours }> => {
    try {
      await requireAdmin(data?.token || data?.pin);
      const saved = await writeShopHoursToSupabase({ ...DEFAULT_SHOP_HOURS });
      return { success: true, hours: saved };
    } catch (err) {
      throw toSafeError(err);
    }
  });
