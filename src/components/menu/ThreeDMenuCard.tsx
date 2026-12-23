import React from 'react';
import { Plus } from 'lucide-react';
import type { MenuItem } from '../../types';
import { getValidCompareAtPrice, getSavingsPercent } from '../../lib/cart';
import { resolveProductPhoto } from '../../lib/photoCatalog';

interface Props {
  item: MenuItem;
  onAddToCart: (item: MenuItem) => void;
  priority?: boolean;
}

export function ThreeDMenuCard({ item, onAddToCart, priority = false }: Props) {
  const isAvailable = item.is_available !== false;
  const compareAtPrice = getValidCompareAtPrice(item.price, item.original_price);
  const savingsPercent = getSavingsPercent(item.price, compareAtPrice);
  const photo = resolveProductPhoto(item);

  return (
    <article className="w-full h-full flex flex-col group">
      <div className="relative card-craft card-craft-hover h-full flex flex-col overflow-hidden">
        {/* Save Badge */}
        {compareAtPrice && savingsPercent > 0 && (
          <div className="absolute top-2.5 left-2.5 z-10 bg-emerald-700 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full shadow-sm">
            Save {savingsPercent}%
          </div>
        )}

        {/* Full-bleed 4:3 Product Photography */}
        <div
          className={`aspect-[4/3] w-full overflow-hidden relative shrink-0 ${
            photo.fit === 'contain' ? 'bg-secondary' : 'bg-secondary/70'
          }`}
        >
          <img
            src={photo.src}
            alt={item.name}
            width={480}
            height={360}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            decoding="async"
            onError={(e) => {
              e.currentTarget.src = '/placeholder.webp';
            }}
            className={`w-full h-full transition-transform duration-500 group-hover:scale-[1.04] ${
              photo.fit === 'contain' ? 'object-contain p-2' : 'object-cover'
            }`}
          />
          {!isAvailable && (
            <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
              <span className="px-3 py-1 rounded-full bg-card/95 text-foreground text-xs font-bold">
                Currently Unavailable
              </span>
            </div>
          )}
        </div>

        {/* Card Content */}
        <div className="p-3 sm:p-4 flex-1 flex flex-col">
          <div className="flex-1 flex flex-col">
            <h3 className="font-display text-sm sm:text-base font-bold text-foreground tracking-tight leading-snug line-clamp-2 min-h-[2.4rem]">
              {item.name}
            </h3>

            {item.description ? (
              <p className="text-muted-foreground text-[11px] sm:text-xs mt-1 mb-3 line-clamp-2 leading-relaxed">
                {item.description}
              </p>
            ) : (
              <div className="mb-2.5" />
            )}
          </div>

          <div className="mt-auto pt-2.5 border-t border-border/60 space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="price-num font-display font-extrabold text-sm sm:text-base text-foreground whitespace-nowrap">
                  PKR {item.price.toLocaleString()}
                </span>
                {compareAtPrice && (
                  <span className="price-num text-muted-foreground line-through text-[11px] whitespace-nowrap">
                    PKR {compareAtPrice.toLocaleString()}
                  </span>
                )}
              </div>
              {Array.isArray(item.variants) && item.variants.length > 0 && (
                <span className="text-[10px] font-semibold uppercase tracking-wide text-primary bg-secondary px-2 py-0.5 rounded-full shrink-0">
                  Options
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!isAvailable}
              onClick={() => isAvailable && onAddToCart(item)}
              aria-label={isAvailable ? `Add to Cart, ${item.name}` : `${item.name} is currently unavailable`}
              className="btn-craft-primary w-full h-9 sm:h-10 px-3 text-xs sm:text-sm rounded-xl"
            >
              {isAvailable ? (
                <>
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Add to Cart</span>
                </>
              ) : (
                <span>Unavailable</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
