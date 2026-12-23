import { Link } from '@tanstack/react-router';
import React from 'react';
import { Trash2, X, ShoppingBag, Minus, Plus, ArrowRight, Truck } from 'lucide-react';
import type { CartItem, ItemVariant } from '../../types';
import { getCartSubtotal, lineTotal, getCartLineId, getValidCompareAtPrice } from '../../lib/cart';
import { resolveProductPhoto } from '../../lib/photoCatalog';
import { useShopStatus } from '../../hooks/useShopStatus';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  items: (CartItem & { name: string; image_url: string })[];
  onUpdateQuantity: (menu_item_id: string, variants: ItemVariant[], delta: number) => void;
  onRemoveItem: (menu_item_id: string, variants: ItemVariant[]) => void;
  onClearCart: () => void;
}

export function CartDrawer({ isOpen, onClose, items, onUpdateQuantity, onRemoveItem, onClearCart }: Props) {
  const shopStatus = useShopStatus();
  if (!isOpen) return null;

  const subtotal = getCartSubtotal(items);
  const totalCount = items.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const totalSavings = items.reduce((sum, item) => {
    const comp = getValidCompareAtPrice(item.price, item.original_price);
    return comp ? sum + (comp - Number(item.price)) * (item.quantity || 1) : sum;
  }, 0);
  const total = subtotal;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px] z-[60] animate-in fade-in duration-150"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shopping Cart"
        className="fixed top-0 right-0 h-[100dvh] w-full max-w-md bg-card text-card-foreground shadow-2xl z-[65] border-l border-border flex flex-col animate-in slide-in-from-right duration-200"
      >
        <header className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-border flex justify-between items-center gap-2 bg-card shrink-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-foreground flex items-center gap-2 whitespace-nowrap">
              Your Order
              <span className="price-num bg-primary text-primary-foreground text-xs font-bold px-2 py-0.5 rounded-full">
                {totalCount}
              </span>
            </h2>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                aria-label="Clear Cart"
                className="text-xs text-destructive hover:bg-destructive/10 px-2 sm:px-2.5 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap"
              >
                <span className="hidden sm:inline">Clear Cart</span>
                <span className="sm:hidden">Clear</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cart drawer"
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="flex-grow overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
              <div className="h-16 w-16 rounded-2xl bg-secondary border border-border flex items-center justify-center text-muted-foreground mb-4">
                <ShoppingBag className="h-8 w-8" aria-hidden="true" />
              </div>
              <h3 className="font-display font-bold text-lg text-foreground">Your cart is empty</h3>
              <p className="text-sm text-muted-foreground mt-1 mb-6 max-w-xs">
                Explore our freshly grilled shawarma, crispy burgers, pizzas, and value deals.
              </p>
              <Link to="/menu" onClick={onClose} preload="intent" className="btn-craft-primary h-11 px-7 text-sm">
                <span>Browse Menu</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            items.map((item) => {
              const itemTotal = lineTotal(item);
              const lineKey = getCartLineId(item.menu_item_id, item.variants || []);
              const photo = resolveProductPhoto(item);
              const comp = getValidCompareAtPrice(item.price, item.original_price);
              const varTotal = (item.variants || []).reduce((s, v) => s + (Number(v.price) || 0), 0);
              const origTotal = comp ? (comp + varTotal) * (item.quantity || 1) : null;

              return (
                <div key={lineKey} className="flex gap-3 sm:gap-3.5 pb-4 border-b border-border/80 last:border-b-0 min-w-0">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-secondary border border-border/60 shrink-0">
                    <img
                      src={photo.src}
                      alt={item.name}
                      onError={(e) => {
                        e.currentTarget.src = '/placeholder.webp';
                      }}
                      className={`w-full h-full ${photo.fit === 'contain' ? 'object-contain p-1.5' : 'object-cover'}`}
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div>
                      <h3 className="font-display text-sm font-bold text-foreground truncate">{item.name}</h3>
                      {item.variants && item.variants.length > 0 && (
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          + {item.variants.map(v => v.name).join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-between items-center mt-2.5 gap-2">
                      <div className="flex gap-1.5 items-center">
                        <div className="inline-flex items-center bg-secondary border border-border/70 rounded-xl p-0.5">
                          <button
                            type="button"
                            onClick={() => onUpdateQuantity(item.menu_item_id, item.variants || [], -1)}
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-card transition-colors"
                          >
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <span className="price-num w-7 text-center text-foreground text-xs font-bold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => onUpdateQuantity(item.menu_item_id, item.variants || [], 1)}
                            aria-label={`Increase quantity of ${item.name}`}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-card transition-colors"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.menu_item_id, item.variants || [])}
                          aria-label={`Remove ${item.name}`}
                          title="Remove item"
                          className="w-8 h-8 rounded-xl text-destructive hover:bg-destructive/10 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="text-right shrink-0">
                        {origTotal && (
                          <span className="price-num block text-[11px] text-muted-foreground line-through leading-none mb-0.5 whitespace-nowrap">
                            PKR {origTotal.toLocaleString()}
                          </span>
                        )}
                        <span className="price-num font-display font-bold text-sm text-foreground whitespace-nowrap">
                          PKR {itemTotal.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {items.length > 0 && (
          <div className="p-5 bg-background border-t border-border space-y-3.5 shrink-0 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="rounded-xl bg-secondary/70 px-3.5 py-2.5 text-xs text-muted-foreground border border-border/70 flex items-start gap-2">
              <Truck className="h-4 w-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <span>Free delivery within 5 km. Distance &amp; COD fees (orders under PKR 1,000) apply at checkout.</span>
            </div>

            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span className="price-num font-semibold text-foreground">PKR {subtotal.toLocaleString()}</span>
              </div>
              {totalSavings > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
                  <span>Menu Savings</span>
                  <span className="price-num">-PKR {totalSavings.toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between text-muted-foreground text-xs">
                <span>Delivery &amp; fees</span>
                <span>Calculated at checkout</span>
              </div>
              <div className="flex justify-between text-foreground text-lg font-display font-extrabold pt-2.5 border-t border-border">
                <span>Total</span>
                <span className="price-num text-primary">PKR {total.toLocaleString()}</span>
              </div>
            </div>

            {!shopStatus.open && (
              <div role="alert" className="rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 p-3 text-xs font-medium leading-relaxed">
                {shopStatus.closedMessage}
              </div>
            )}

            <Link
              to="/checkout"
              onClick={onClose}
              preload="intent"
              className="btn-craft-primary w-full h-12 text-sm sm:text-base rounded-xl"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    </>
  );
}
