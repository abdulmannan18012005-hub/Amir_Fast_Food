import React from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useLiveOrder } from '../../hooks/useLiveOrder';
import { usePushSetup } from '../../hooks/usePushSetup';
import { OrderStatusView } from '../../components/orders/OrderStatusView';
import { ChevronLeft, RefreshCw, WifiOff, XCircle, UtensilsCrossed, Home } from 'lucide-react';

export const Route = createFileRoute('/orders/$orderId')({
  validateSearch: (search: Record<string, unknown>): { t?: string } => ({
    t: typeof search.t === 'string' && search.t.trim() ? search.t.trim() : undefined,
  }),
  component: OrderPage,
  head: () => ({
    meta: [
      { title: 'Track Order | Amir Fast Food' }
    ]
  })
});

function OrderPage() {
  const { orderId } = Route.useParams();
  const { t } = Route.useSearch();
  const { order, loading, error, isReconnecting, retryNow } = useLiveOrder(orderId, undefined, t);
  const { enableOrderNotifications } = usePushSetup();

  if (loading && !order) {
    return (
      <div className="container py-20 max-w-2xl flex flex-col items-center justify-center min-h-[60vh]">
        <div className="h-14 w-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4">
          <RefreshCw className="w-7 h-7 animate-spin" aria-hidden="true" />
        </div>
        <p className="text-foreground font-semibold">Loading your order...</p>
        <p className="text-xs text-muted-foreground mt-1">Fetching live kitchen &amp; delivery updates</p>
      </div>
    );
  }

  if (isReconnecting && !order) {
    return (
      <div className="container py-16 sm:py-24 max-w-xl">
        <div className="card-craft p-8 sm:p-10 text-center space-y-5">
          <div className="w-16 h-16 bg-amber-500/10 border border-amber-500/25 rounded-2xl flex items-center justify-center mx-auto">
            <WifiOff className="w-8 h-8 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-foreground">Connection Interrupted</h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              We couldn&apos;t reach the server right now. Retrying automatically as soon as your connection recovers.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => retryNow()}
              className="btn-craft-primary h-11 px-6 text-sm w-full sm:w-auto"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Retry Now</span>
            </button>
            <Link to="/" className="btn-craft-secondary h-11 px-6 text-sm w-full sm:w-auto">
              <Home className="w-4 h-4" aria-hidden="true" />
              <span>Return Home</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="container py-16 sm:py-24 max-w-xl">
        <div className="card-craft p-8 sm:p-10 text-center space-y-5">
          <div className="w-16 h-16 bg-destructive/10 border border-destructive/20 rounded-2xl flex items-center justify-center mx-auto">
            <XCircle className="w-8 h-8 text-destructive" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-foreground">Order Not Found</h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              We couldn&apos;t find an order matching this ID. It may be invalid, expired, or from an older session.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link to="/menu" className="btn-craft-primary h-11 px-6 text-sm w-full sm:w-auto">
              <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
              <span>Browse Menu</span>
            </Link>
            <Link to="/" className="btn-craft-secondary h-11 px-6 text-sm w-full sm:w-auto">
              <Home className="w-4 h-4" aria-hidden="true" />
              <span>Return Home</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container max-w-2xl py-4 sm:py-8 min-h-[75dvh] flex flex-col">
      <div className="card-craft overflow-hidden flex-1 flex flex-col">
        <div className="bg-card px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 border-b border-border">
          <div className="flex items-center gap-2.5">
            <Link
              to="/"
              aria-label="Back to homepage"
              className="p-2 -ml-1.5 rounded-xl hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </Link>
            <h1 className="font-display font-bold text-lg text-foreground">Track Order</h1>
          </div>
          {isReconnecting && (
            <span role="status" className="text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/15 border border-amber-500/25 px-2.5 py-1 rounded-full">
              Reconnecting...
            </span>
          )}
        </div>

        <div className="flex-1 overflow-hidden">
          <OrderStatusView
            order={order}
            onNotify={() => enableOrderNotifications(order.id)}
          />
        </div>
      </div>
    </div>
  );
}
