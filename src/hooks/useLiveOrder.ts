import { useState, useEffect, useRef, useCallback } from 'react';
import { getPublicOrders } from '../lib/backendApi';
import { OrderStatus } from '../lib/orderStatus';
import { getLocal, setLocal } from '../lib/storage';
import { getTrackingToken, getCancellationToken } from '../lib/activeOrders';

export type LiveOrder = {
  id: string;
  shortCode: string;
  authorized?: boolean;
  status: OrderStatus;
  payment_review_status?: 'not_required' | 'pending' | 'approved' | 'rejected';
  payment_verified_at?: string | null;
  payment_trx_id_masked?: string | null;
  created_at: string;
  status_changed_at: string;
  canceled_at: string | null;
  cancellation_source?: 'customer' | 'admin' | 'system' | null;
  refund_status?: 'not_required' | 'pending_review' | 'approved' | 'paid' | 'rejected' | null;
  refund_proof_path?: string | null;
  refund_reviewed_at?: string | null;
  refund_paid_at?: string | null;
  refund_trx_ref?: string | null;
  refund_admin_note?: string | null;
  payment_method: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  customer_name: string;
  delivery_address: string | null;
  rider_name: string | null;
  rider_phone: string | null;
  cancel_reason: string | null;
  items: { name: string; quantity: number; unit_price: number; variants: any[] }[];
};

type SharedOrderFetchEntry = {
  promise: Promise<any[]>;
  settledAt: number | null;
  result?: any[];
};

const sharedOrderFetches = new Map<string, SharedOrderFetchEntry>();
const DEDUP_COALESCE_WINDOW_MS = 350;

async function fetchPublicOrderCoalesced(orderId: string, token?: string, force = false): Promise<any[]> {
  const key = `${orderId}::${token || ''}`;
  const now = Date.now();
  const existing = sharedOrderFetches.get(key);

  if (existing && !force) {
    if (existing.settledAt === null) {
      return existing.promise;
    }
    if (now - existing.settledAt < DEDUP_COALESCE_WINDOW_MS && existing.result !== undefined) {
      return existing.result;
    }
  }

  const entry: SharedOrderFetchEntry = {
    settledAt: null,
    promise: Promise.resolve([]),
  };

  entry.promise = getPublicOrders({
    data: {
      orderIds: [orderId],
      ...(token ? { trackingToken: token } : {}),
    },
  })
    .then((res) => {
      entry.settledAt = Date.now();
      entry.result = Array.isArray(res) ? res : [];
      return entry.result;
    })
    .catch((err) => {
      sharedOrderFetches.delete(key);
      throw err;
    })
    .finally(() => {
      setTimeout(() => {
        if (sharedOrderFetches.get(key) === entry) {
          sharedOrderFetches.delete(key);
        }
      }, DEDUP_COALESCE_WINDOW_MS);
    });

  sharedOrderFetches.set(key, entry);
  return entry.promise;
}

export function useLiveOrder(
  orderId: string | null, 
  onStatusChange?: (newStatus: OrderStatus, oldStatus: OrderStatus | null, order: LiveOrder) => void,
  explicitTrackingToken?: string
) {
  const [order, setOrder] = useState<LiveOrder | null>(() => {
    if (!orderId) return null;
    return getLocal(`order_cache_${orderId}`, null);
  });
  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const notFoundCountRef = useRef(0);
  const statusRef = useRef<OrderStatus | null>(order?.status || null);
  const onStatusChangeRef = useRef(onStatusChange);
  const manualFetchRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  const retryNow = useCallback(() => {
    if (manualFetchRef.current) {
      return manualFetchRef.current();
    }
    return Promise.resolve();
  }, []);

  useEffect(() => {
    if (!orderId) {
      setOrder(null);
      setLoading(false);
      setError(false);
      setIsReconnecting(false);
      manualFetchRef.current = null;
      return;
    }

    const cached = getLocal<LiveOrder | null>(`order_cache_${orderId}`, null);
    if (cached) {
      setOrder(cached);
      statusRef.current = cached.status;
    } else {
      setOrder(null);
      setLoading(true);
    }

    let isSubscribed = true;
    let fetchTimeout: any;
    let eventCoalesceTimer: any;
    let inFlightPromise: Promise<void> | null = null;
    let latestSeq = 0;
    let consecutiveFailures = 0;
    let lastCompletedAt = 0;

    const getPollIntervalMs = () => {
      if (consecutiveFailures <= 1) return 5000;
      if (consecutiveFailures === 2) return 10000;
      if (consecutiveFailures === 3) return 20000;
      return 30000;
    };

    const scheduleNext = () => {
      clearTimeout(fetchTimeout);
      if (!isSubscribed) return;

      const isFinal = statusRef.current === 'delivered' || statusRef.current === 'canceled';
      if (isFinal) return; // Stop polling when final

      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return; // Pause background timer while tab is hidden; visibilitychange wakes immediately
      }

      fetchTimeout = setTimeout(() => {
        fetchOrder(false).finally(scheduleNext);
      }, getPollIntervalMs());
    };

    const fetchOrder = async (force = false): Promise<void> => {
      if (inFlightPromise && !force) {
        return inFlightPromise;
      }

      const seq = ++latestSeq;
      const run = (async () => {
        try {
          const token = explicitTrackingToken || getTrackingToken(orderId) || getCancellationToken(orderId) || undefined;
          const dataArray = await fetchPublicOrderCoalesced(orderId, token, force);
          if (!isSubscribed || seq !== latestSeq) return;

          consecutiveFailures = 0;
          lastCompletedAt = Date.now();

          if (dataArray && dataArray.length > 0) {
            notFoundCountRef.current = 0;
            const data = dataArray[0] as LiveOrder;
            setError(false);
            setIsReconnecting(false);
            setOrder(data);
            setLocal(`order_cache_${orderId}`, data);

            if (statusRef.current && statusRef.current !== data.status && onStatusChangeRef.current) {
              onStatusChangeRef.current(data.status, statusRef.current, data);
            }
            statusRef.current = data.status;
          } else {
            // Confirmed empty response from server means order ID does not exist
            setOrder(null);
            setError(true);
            setIsReconnecting(false);
          }
        } catch {
          if (!isSubscribed || seq !== latestSeq) return;
          consecutiveFailures += 1;
          setIsReconnecting(true);
        } finally {
          if (isSubscribed && seq === latestSeq) setLoading(false);
        }
      })();

      inFlightPromise = run.finally(() => {
        if (inFlightPromise === run) {
          inFlightPromise = null;
        }
      });
      return inFlightPromise;
    };

    manualFetchRef.current = async () => {
      await fetchOrder(true);
      scheduleNext();
    };

    fetchOrder(false).finally(() => {
      scheduleNext();
    });

    const handleCoalescedWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        clearTimeout(fetchTimeout);
        return;
      }
      const isFinal = statusRef.current === 'delivered' || statusRef.current === 'canceled';
      if (isFinal) return;

      clearTimeout(eventCoalesceTimer);
      eventCoalesceTimer = setTimeout(() => {
        if (!isSubscribed || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return;
        if (Date.now() - lastCompletedAt < 800) {
          scheduleNext();
          return;
        }
        fetchOrder(false).finally(scheduleNext);
      }, 250);
    };
    
    document.addEventListener('visibilitychange', handleCoalescedWake);
    window.addEventListener('focus', handleCoalescedWake);
    window.addEventListener('online', handleCoalescedWake);
    window.addEventListener('pageshow', handleCoalescedWake);
    
    const handleOrderUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ orderId?: string }>).detail;
      if (!detail?.orderId || detail.orderId === orderId) {
        fetchOrder(true).finally(scheduleNext);
      }
    };
    window.addEventListener('orderUpdated', handleOrderUpdated);

    const handleMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'ORDER_UPDATE' && e.data.orderId === orderId) {
        fetchOrder(true).finally(scheduleNext);
      }
    };
    navigator.serviceWorker?.addEventListener('message', handleMessage);

    return () => {
      isSubscribed = false;
      manualFetchRef.current = null;
      clearTimeout(fetchTimeout);
      clearTimeout(eventCoalesceTimer);
      document.removeEventListener('visibilitychange', handleCoalescedWake);
      window.removeEventListener('focus', handleCoalescedWake);
      window.removeEventListener('online', handleCoalescedWake);
      window.removeEventListener('pageshow', handleCoalescedWake);
      window.removeEventListener('orderUpdated', handleOrderUpdated);
      navigator.serviceWorker?.removeEventListener('message', handleMessage);
    };
  }, [orderId, explicitTrackingToken]);

  return { order, loading, error, isReconnecting, retryNow };
}
