import { createFileRoute, Link } from '@tanstack/react-router';
import { seo } from '../lib/seo';
import React, { useState, useEffect } from 'react';
import { ShoppingBag, Trash2, Minus, Plus, ArrowRight, UtensilsCrossed, Truck } from 'lucide-react';
import { useShopStatus } from '../hooks/useShopStatus';
import { usePublishedLayout } from '../lib/layoutContext';
import {
  getCart,
  getCartSubtotal,
  lineTotal,
  getCartLineId,
  getValidCompareAtPrice,
  updateItemQuantity,
  removeItem,
  clearCart,
  areVariantsEqual,
} from '../lib/cart';
import { resolveProductPhoto } from '../lib/photoCatalog';
import type { CartItem, ItemVariant } from '../types';

export const Route = createFileRoute('/cart')({
  head: () => seo({ title: 'Your Cart - Amir Fast Food', description: 'Review your cart at Amir Fast Food.', path: '/cart' }),
  component: CartPage,
});

function CartPage() {
  const shopStatus = useShopStatus();
  const cartCopy = usePublishedLayout().cart;
  const [items, setItems] = useState<CartItem[]>([]);

  useEffect(() => {
    const sync = () => setItems(getCart());
    sync();
    window.addEventListener('cartUpdated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('cartUpdated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const handleQty = (id: string, variants: ItemVariant[], delta: number) => {
    const found = items.find(i => i.menu_item_id === id && areVariantsEqual(i.variants || [], variants));
    if (found) {
      updateItemQuantity(id, variants, found.quantity + delta);
    }
  };

  const handleRemove = (id: string, variants: ItemVariant[]) => {
    removeItem(id, variants);
  };

  const handleClear = () => {
    clearCart();
  };

  const subtotal = getCartSubtotal(items);
  const totalCount = items.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const totalSavings = items.reduce((sum, i) => {
    const comp = getValidCompareAtPrice(i.price, i.original_price);
    return comp ? sum + (comp - Number(i.price)) * (i.quantity || 1) : sum;
  }, 0);

  return (
    <div className="container py-8 sm:py-14 w-full min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
            Order Review
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-foreground tracking-tight mt-1">
            {cartCopy.cartHeading}
            {totalCount > 0 && (
              <span className="price-num text-base sm:text-lg font-semibold text-muted-foreground ml-2.5">
                ({totalCount} {totalCount === 1 ? 'item' : 'items'})
              </span>
            )}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {cartCopy.cartDescription} Ordering hours: {shopStatus.hoursDisplay} (PKT).
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link to="/menu" preload="intent" className="btn-craft-secondary h-10 px-4 text-xs sm:text-sm">
            <UtensilsCrossed className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Add More Items</span>
          </Link>
          {items.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="h-10 px-3.5 rounded-full text-xs sm:text-sm font-semibold text-destructive hover:bg-destructive/10 transition-colors"
            >
              Clear Cart
            </button>
          )}
        </div>
      </div>

      {!shopStatus.open && (
        <div role="alert" className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 rounded-2xl text-xs sm:text-sm font-medium leading-relaxed">
          {shopStatus.closedMessage}
        </div>
      )}

      {items.length === 0 ? (
        <div className="card-craft max-w-xl mx-auto p-8 sm:p-12 text-center space-y-5">
          <div className="w-16 h-16 bg-secondary border border-border rounded-2xl flex items-center justify-center mx-auto text-primary">
            <ShoppingBag className="h-8 w-8" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold text-foreground">Your cart is empty</h2>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
              Add freshly made burgers, shawarma, pizzas, or value deals from our menu to start your order.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link to="/menu" preload="intent" className="btn-craft-primary h-12 px-8 text-sm w-full sm:w-auto">
              <span>Explore Menu</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('openCart'))}
              className="btn-craft-secondary h-12 px-6 text-sm w-full sm:w-auto"
            >
              {cartCopy.cartButtonLabel}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Line Items */}
          <div className="lg:col-span-8 space-y-3.5">
            {items.map((item) => {
              const itemTotal = lineTotal(item);
              const lineKey = getCartLineId(item.menu_item_id, item.variants || []);
              const photo = resolveProductPhoto(item);
              const comp = getValidCompareAtPrice(item.price, item.original_price);
              const varTotal = (item.variants || []).reduce((s, v) => s + (Number(v.price) || 0), 0);
              const origTotal = comp ? (comp + varTotal) * (item.quantity || 1) : null;

              return (
                <div key={lineKey} className="card-craft p-4 sm:p-5 flex gap-4 items-center">
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden bg-secondary border border-border/60 shrink-0">
                    <img
                      src={photo.src}
                      alt={item.name}
                      onError={(e) => {
                        e.currentTarget.src = '/placeholder.webp';
                      }}
                      className={`w-full h-full ${photo.fit === 'contain' ? 'object-contain p-1.5' : 'object-cover'}`}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1 sm:gap-4">
                      <div className="min-w-0">
                        <h2 className="font-display font-bold text-base sm:text-lg text-foreground truncate">
                          {item.name}
                        </h2>
                        <p className="price-num text-xs text-muted-foreground mt-0.5">
                          PKR {Number(item.price).toLocaleString()} each
                        </p>
                        {item.variants && item.variants.length > 0 && (
                          <p className="text-xs text-primary font-medium mt-1">
                            + {item.variants.map(v => v.name).join(', ')}
                          </p>
                        )}
                      </div>

                      <div className="sm:text-right shrink-0">
                        {origTotal && (
                          <span className="price-num block text-xs text-muted-foreground line-through">
                            PKR {origTotal.toLocaleString()}
                          </span>
                        )}
                        <span className="price-num font-display font-extrabold text-base sm:text-lg text-foreground">
                          PKR {itemTotal.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t border-border/60">
                      <div className="inline-flex items-center bg-secondary border border-border/70 rounded-xl p-0.5">
                        <button
                          type="button"
                          onClick={() => handleQty(item.menu_item_id, item.variants || [], -1)}
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-card transition-colors"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span className="price-num w-9 text-center text-sm font-bold text-foreground">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQty(item.menu_item_id, item.variants || [], 1)}
                          aria-label={`Increase quantity of ${item.name}`}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-card transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemove(item.menu_item_id, item.variants || [])}
                        aria-label={`Remove ${item.name}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10 px-2.5 py-1.5 rounded-lg transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Sticky Order Summary */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24 card-craft p-5 sm:p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-foreground">Order Summary</h2>

            <div className="rounded-xl bg-secondary/70 p-3.5 text-xs text-muted-foreground border border-border/70 flex items-start gap-2.5">
              <Truck className="h-4 w-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <span>Free delivery within 5 km of Kakazai, Lahore. Distance and COD fees apply at checkout where applicable.</span>
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal ({totalCount} items)</span>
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
              <div className="flex justify-between items-baseline pt-3.5 border-t border-border">
                <span className="font-display font-bold text-base text-foreground">Estimated Total</span>
                <span className="price-num font-display font-extrabold text-xl text-primary">
                  PKR {subtotal.toLocaleString()}
                </span>
              </div>
            </div>

            <Link
              to="/checkout"
              preload="intent"
              className="btn-craft-primary w-full h-12 text-sm sm:text-base rounded-xl"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </aside>
        </div>
      )}
    </div>
  );
}
