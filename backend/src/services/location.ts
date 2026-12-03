import type { Request } from 'express';
import { env } from '../config/env.js';
import { getClientIp } from '../middleware/auth.js';
import { checkRateLimit } from './rateLimit.js';

const geoCache = new Map<string, string>();

function fetchNominatim(url: string) {
  const ua = env.gmailUser ? `AMR Fast Food / ${env.gmailUser}` : 'AMR Fast Food (https://amir-fast-food.vercel.app)';
  return fetch(url, {
    headers: { 'User-Agent': ua },
    signal: AbortSignal.timeout(6000),
  });
}

export async function reverseGeocode(lat: number, lng: number, req?: Request): Promise<string | null> {
  const ip = getClientIp(req);
  if (!(await checkRateLimit(ip, 'reverse_geocode', 30, 600000))) {
    return null;
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 23 || lat > 37 || lng < 60 || lng > 78) {
    return null;
  }

  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (geoCache.has(cacheKey)) {
    return geoCache.get(cacheKey) || null;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1&zoom=18&accept-language=en`;
    const res = await fetchNominatim(url);
    if (!res.ok) return null;
    const data = (await res.json()) as { address?: Record<string, string> };
    if (!data || !data.address) return null;

    const { house_number, road, neighbourhood, suburb, city } = data.address;
    const parts = [house_number, road, neighbourhood, suburb, city].filter(Boolean);
    const addressString = parts.join(', ');

    if (addressString) {
      if (geoCache.size > 200) {
        const firstKey = geoCache.keys().next().value;
        if (firstKey) geoCache.delete(firstKey);
      }
      geoCache.set(cacheKey, addressString);
    }
    return addressString || null;
  } catch (err) {
    console.warn('Reverse geocode error:', err);
    return null;
  }
}

export async function forwardGeocode(address: string): Promise<{ lat: number; lng: number } | null> {
  if (!address || address.length < 5) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address)}&format=json&limit=1&countrycodes=pk`;
    const res = await fetchNominatim(url);
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    if (data && data.length > 0 && data[0]?.lat && data[0]?.lon) {
      return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
    }
    return null;
  } catch (err) {
    console.warn('Forward geocode error:', err);
    return null;
  }
}
