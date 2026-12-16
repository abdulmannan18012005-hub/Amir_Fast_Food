export const SHOP_NAME = 'Amir Fast Food';
export const SHOP_WEBSITE_URL = 'https://amir-fast-food.vercel.app/';
export const SHOP_ADDRESS = 'Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, 54000';
export const SHOP_LAT = 31.499767;
export const SHOP_LNG = 74.259939;
export const SHOP_PHONE_DISPLAY = '+92 301 4265785';
export const SHOP_PHONE_LOCAL = '0301 4265785';
export const SHOP_WHATSAPP = '923014265785';
export interface ShopOperatingHours {
  openTime: string;  // 24h 'HH:MM' in Asia/Karachi
  closeTime: string; // 24h 'HH:MM' in Asia/Karachi
  updatedAt?: string;
}

export const SHOP_HOURS_OPEN = '18:00';
export const SHOP_HOURS_CLOSE = '02:00';
export const SHOP_HOURS_DISPLAY = 'Every day, 6:00 PM – 2:00 AM';
export const DEFAULT_SHOP_HOURS: ShopOperatingHours = {
  openTime: SHOP_HOURS_OPEN,
  closeTime: SHOP_HOURS_CLOSE,
};
export const SHOP_TIMEZONE = 'Asia/Karachi';

export interface ParsedTime24h {
  hour: number;
  minute: number;
  totalMinutes: number;
  normalized: string;
}

export function parseTime24h(raw: unknown): ParsedTime24h | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const normalized = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return {
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    normalized,
  };
}

export function validateShopHours(
  openTime: unknown,
  closeTime: unknown
): { ok: true; value: ShopOperatingHours } | { ok: false; error: string } {
  const openParsed = parseTime24h(openTime);
  if (!openParsed) {
    return { ok: false, error: 'Please choose a valid opening time (HH:MM).' };
  }
  const closeParsed = parseTime24h(closeTime);
  if (!closeParsed) {
    return { ok: false, error: 'Please choose a valid closing time (HH:MM).' };
  }
  if (openParsed.totalMinutes === closeParsed.totalMinutes) {
    return { ok: false, error: 'Opening and closing times cannot be the same.' };
  }
  return {
    ok: true,
    value: {
      openTime: openParsed.normalized,
      closeTime: closeParsed.normalized,
    },
  };
}

export function normalizeShopHours(raw?: Partial<ShopOperatingHours> | null): ShopOperatingHours {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHOP_HOURS };
  const check = validateShopHours(raw.openTime, raw.closeTime);
  if (!check.ok) return { ...DEFAULT_SHOP_HOURS };
  return {
    ...check.value,
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function formatTime12h(time24: string): string {
  const parsed = parseTime24h(time24);
  if (!parsed) return time24;
  const period = parsed.hour >= 12 ? 'PM' : 'AM';
  const hour12 = parsed.hour % 12 === 0 ? 12 : parsed.hour % 12;
  return `${hour12}:${String(parsed.minute).padStart(2, '0')} ${period}`;
}

export function formatShopHoursRange(hours?: Partial<ShopOperatingHours> | null): string {
  const safe = normalizeShopHours(hours);
  return `${formatTime12h(safe.openTime)} – ${formatTime12h(safe.closeTime)}`;
}

export function formatShopHoursDisplay(hours?: Partial<ShopOperatingHours> | null): string {
  return `Every day, ${formatShopHoursRange(hours)}`;
}

export function isOvernightSchedule(hours?: Partial<ShopOperatingHours> | null): boolean {
  const safe = normalizeShopHours(hours);
  const openParsed = parseTime24h(safe.openTime)!;
  const closeParsed = parseTime24h(safe.closeTime)!;
  return openParsed.totalMinutes > closeParsed.totalMinutes;
}

export function syncHoursStringInText(
  text: string,
  hours?: Partial<ShopOperatingHours> | null
): string {
  if (typeof text !== 'string' || !text.trim()) return text;
  const safe = normalizeShopHours(hours);
  const display = formatShopHoursDisplay(safe);
  const range = formatShopHoursRange(safe);
  // Replace "Every day, H:MM AM/PM – H:MM AM/PM" patterns, then standalone default range if present
  return text
    .replace(
      /Every day,\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s*[–-]\s*\d{1,2}:\d{2}\s*(?:AM|PM)/gi,
      display
    )
    .replace(/6:00\s*PM\s*[–-]\s*2:00\s*AM/gi, range);
}
export const SHOP_DELIVERY_RADIUS_FREE_KM = 5;
export const SHOP_DELIVERY_FEE_PER_KM = 100;
export const SHOP_DELIVERY_MAX_KM = 15;
export const SHOP_COD_THRESHOLD = 1000;
export const SHOP_COD_FEE = 100;
export const SHOP_ESTIMATED_DELIVERY_TIME = 'Estimated delivery 30–40 minutes, depending on distance and order volume';
export const SHOP_CANCELLATION_POLICY = 'You can cancel an order online on the tracking page only while its status is "Order Received" (before kitchen preparation begins). Once preparation starts, online cancellation closes — please call 0301 4265785 for assistance.';
export const SHOP_PAYMENT_METHODS = 'Cash on Delivery (COD), EasyPaisa, and JazzCash manual transfer';
export const SHOP_PAYMENT_VERIFICATION_NOTE = "Online-transfer orders start preparation after we verify the Transaction ID in our EasyPaisa/JazzCash app.";
export const MAX_ORDERS_PER_DEVICE_PER_DAY = 20;

export interface PktDayWindow {
  dayKey: string;
  secondsUntilMidnight: number;
  resetLabel: string;
}

export function getPktDayWindow(now: Date = new Date()): PktDayWindow {
  // Pakistan Standard Time is fixed UTC+5 (no DST)
  const pktMs = now.getTime() + 5 * 60 * 60 * 1000;
  const pktDate = new Date(pktMs);
  const dayKey = pktDate.toISOString().slice(0, 10);
  const elapsedSeconds =
    pktDate.getUTCHours() * 3600 +
    pktDate.getUTCMinutes() * 60 +
    pktDate.getUTCSeconds();
  const secondsUntilMidnight = Math.max(1, 86400 - elapsedSeconds);
  const hoursLeft = Math.floor(secondsUntilMidnight / 3600);
  const minsLeft = Math.max(1, Math.ceil((secondsUntilMidnight % 3600) / 60));
  const resetLabel = hoursLeft > 0
    ? `${hoursLeft}h ${minsLeft === 60 ? 0 : minsLeft}m (12:00 AM PKT)`
    : `${minsLeft} minute${minsLeft === 1 ? '' : 's'} (12:00 AM PKT)`;
  return { dayKey, secondsUntilMidnight, resetLabel };
}

export interface ShopStatus {
  open: boolean;
  opensAtLabel: string;
  closesAtLabel: string;
  openTime: string;
  closeTime: string;
  hoursDisplay: string;
  isOvernight: boolean;
}

export function getPktMinutesOfDay(now: Date = new Date()): { hour: number; minute: number; currentMinutes: number } {
  // Compute time in Pakistan Time (Asia/Karachi, UTC+5, no DST) using h23 so midnight is 0, never 24
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: SHOP_TIMEZONE,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
  });
  const parts = formatter.formatToParts(now);
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0);
  return { hour, minute, currentMinutes: hour * 60 + minute };
}

export function getClosedShopMessage(status: Pick<ShopStatus, 'opensAtLabel' | 'closesAtLabel'>): string {
  return `Ordering is available daily from ${status.opensAtLabel} to ${status.closesAtLabel} (Pakistan Time). We're closed right now — please try again after ${status.opensAtLabel}.`;
}

export function getShopStatus(
  now: Date = new Date(),
  hours?: Partial<ShopOperatingHours> | null
): ShopStatus {
  const safeHours = normalizeShopHours(hours);
  const { currentMinutes } = getPktMinutesOfDay(now);

  const openParsed = parseTime24h(safeHours.openTime)!;
  const closeParsed = parseTime24h(safeHours.closeTime)!;
  const openMinutes = openParsed.totalMinutes;
  const closeMinutes = closeParsed.totalMinutes;
  const isOvernight = openMinutes > closeMinutes;

  // Closing time is exclusive: at exact closing minute, shop is closed; at exact opening minute, shop is open.
  const isOpen = isOvernight
    ? currentMinutes >= openMinutes || currentMinutes < closeMinutes
    : currentMinutes >= openMinutes && currentMinutes < closeMinutes;

  return {
    open: isOpen,
    opensAtLabel: formatTime12h(safeHours.openTime),
    closesAtLabel: formatTime12h(safeHours.closeTime),
    openTime: safeHours.openTime,
    closeTime: safeHours.closeTime,
    hoursDisplay: formatShopHoursDisplay(safeHours),
    isOvernight,
  };
}
