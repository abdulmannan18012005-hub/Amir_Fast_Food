import { useState, useEffect, useRef } from 'react';
import {
  formatShopHoursDisplay,
  formatTime12h,
  getShopStatus,
  isOvernightSchedule,
  normalizeShopHours,
  parseTime24h,
  type ShopOperatingHours,
  type ShopStatus,
} from '../lib/shop';
import { useConfiguredShopHours } from '../lib/layoutContext';
import { getShopStatusFn } from '../lib/backendApi';

function makeDeterministicStatus(hours: ShopOperatingHours): ShopStatus {
  const safe = normalizeShopHours(hours);
  return {
    open: false,
    opensAtLabel: formatTime12h(safe.openTime),
    closesAtLabel: formatTime12h(safe.closeTime),
    openTime: safe.openTime,
    closeTime: safe.closeTime,
    hoursDisplay: formatShopHoursDisplay(safe),
    isOvernight: isOvernightSchedule(safe),
  };
}

export function getMsUntilNextPktBoundary(
  now: Date = new Date(),
  hours?: Partial<ShopOperatingHours> | null
): number {
  const safe = normalizeShopHours(hours);
  const openParsed = parseTime24h(safe.openTime)!;
  const closeParsed = parseTime24h(safe.closeTime)!;

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const parts = formatter.formatToParts(now);
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0);
  const second = Number(parts.find(p => p.type === 'second')?.value || 0);
  const secOfDay = hour * 3600 + minute * 60 + second;

  const openSec = openParsed.totalMinutes * 60;
  const closeSec = closeParsed.totalMinutes * 60;

  const deltas = [openSec, closeSec].map((targetSec) => {
    const diff = targetSec - secOfDay;
    return diff > 0 ? diff : 24 * 3600 + diff;
  });
  const deltaSec = Math.min(...deltas);
  return Math.max(1000, Math.min(deltaSec * 1000 + 250, 60 * 60 * 1000));
}

export function useShopStatus() {
  const contextHours = useConfiguredShopHours();
  const latestHoursRef = useRef<ShopOperatingHours>(normalizeShopHours(contextHours));
  latestHoursRef.current = normalizeShopHours(contextHours);

  // Deterministic initial value (using root loader's configured hours) prevents SSR hydration mismatch (#418)
  const [status, setStatus] = useState<ShopStatus & {
    deviceDailyLimit?: number;
    deviceDailyUsed?: number;
    deviceDailyRemaining?: number;
    deviceResetLabel?: string;
  }>(() => makeDeterministicStatus(latestHoursRef.current));

  useEffect(() => {
    let mounted = true;
    let boundaryTimer: ReturnType<typeof setTimeout> | null = null;

    const refresh = async () => {
      if (mounted) {
        setStatus(prev => ({
          ...prev,
          ...getShopStatus(new Date(), latestHoursRef.current),
        }));
      }
      try {
        const res = await getShopStatusFn();
        if (mounted && res) {
          latestHoursRef.current = normalizeShopHours({
            openTime: res.openTime,
            closeTime: res.closeTime,
          });
          setStatus({
            open: res.open,
            opensAtLabel: res.opensAtLabel,
            closesAtLabel: res.closesAtLabel,
            openTime: res.openTime,
            closeTime: res.closeTime,
            hoursDisplay: res.hoursDisplay,
            isOvernight: res.isOvernight,
            deviceDailyLimit: res.deviceDailyLimit,
            deviceDailyUsed: res.deviceDailyUsed,
            deviceDailyRemaining: res.deviceDailyRemaining,
            deviceResetLabel: res.deviceResetLabel,
          });
        }
      } catch {
        if (mounted) {
          setStatus(prev => ({
            ...prev,
            ...getShopStatus(new Date(), latestHoursRef.current),
          }));
        }
      }
    };

    const scheduleBoundaryRefresh = () => {
      if (boundaryTimer) clearTimeout(boundaryTimer);
      boundaryTimer = setTimeout(() => {
        if (!mounted) return;
        refresh().finally(scheduleBoundaryRefresh);
      }, getMsUntilNextPktBoundary(new Date(), latestHoursRef.current));
    };

    refresh().finally(scheduleBoundaryRefresh);

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refresh();
      }
    }, 60000);

    const onFocus = () => {
      refresh();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };

    const onHoursUpdated = (e: Event) => {
      const detail = (e as CustomEvent<ShopOperatingHours>).detail;
      if (detail?.openTime && detail?.closeTime) {
        latestHoursRef.current = normalizeShopHours(detail);
      }
      refresh().finally(scheduleBoundaryRefresh);
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('amirShopHoursUpdated', onHoursUpdated);

    return () => {
      mounted = false;
      clearInterval(interval);
      if (boundaryTimer) clearTimeout(boundaryTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('amirShopHoursUpdated', onHoursUpdated);
    };
  }, [contextHours.openTime, contextHours.closeTime]);

  const closedMessage = `Ordering is open daily from ${status.opensAtLabel} to ${status.closesAtLabel} (Pakistan Time). We're closed right now — you can still browse the menu and save items to your cart.`;

  return {
    ...status,
    closedMessage,
  };
}
