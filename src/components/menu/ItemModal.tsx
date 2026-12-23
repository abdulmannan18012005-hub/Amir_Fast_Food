import React, { useState, useEffect, useRef } from 'react';
import { X, Check } from 'lucide-react';
import type { MenuItem, CartItem, ItemVariant } from '../../types';
import { getValidCompareAtPrice, getSavingsPercent } from '../../lib/cart';
import { resolveProductPhoto } from '../../lib/photoCatalog';

interface Props {
  item: MenuItem | null;
  isOpen: boolean;
  onClose: () => void;
  onAddToCart: (cartItem: CartItem) => void;
}

export function ItemModal({ item, isOpen, onClose, onAddToCart }: Props) {
  const [selectedVariants, setSelectedVariants] = useState<ItemVariant[]>([]);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedVariants([]);
    closeBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, item, onClose]);

  if (!isOpen || !item) return null;

  const photo = resolveProductPhoto(item);
  const dbVariants: ItemVariant[] = Array.isArray(item.variants)
    ? item.variants
        .filter(v => v && typeof v.name === 'string' && v.name.trim().length > 0)
        .map(v => ({ name: v.name.trim(), price: Number(v.price) || 0 }))
    : [];

  const toggleVariant = (variant: ItemVariant) => {
    setSelectedVariants(prev =>
      prev.some(x => x.name === variant.name)
        ? prev.filter(x => x.name !== variant.name)
        : [...prev, variant]
    );
  };

  const basePrice = Number(item.price) || 0;
  const baseCompareAt = getValidCompareAtPrice(basePrice, item.original_price);
  const savingsPercent = getSavingsPercent(basePrice, baseCompareAt);
  const variantTotal = selectedVariants.reduce((s, u) => s + (Number(u.price) || 0), 0);
  const total = basePrice + variantTotal;
  const compareAtTotal = baseCompareAt ? baseCompareAt + variantTotal : null;

  const handleComplete = () => {
    onAddToCart({
      menu_item_id: item.id,
      name: item.name,
      price: basePrice,
      original_price: baseCompareAt,
      quantity: 1,
      image_url: item.image_url || '/placeholder.webp',
      variants: selectedVariants,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-[2px] animate-in fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-item-title"
        className="bg-card border border-border w-full max-w-md rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="aspect-[16/10] overflow-hidden relative shrink-0 bg-secondary">
          <img
            src={photo.src}
            alt={item.name}
            onError={(e) => {
              e.currentTarget.src = '/placeholder.webp';
            }}
            className={`w-full h-full ${photo.fit === 'contain' ? 'object-contain p-3' : 'object-cover'}`}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1A1614]/85 via-[#1A1614]/25 to-transparent flex items-end p-5">
            <div>
              <h2 id="modal-item-title" className="font-display text-xl sm:text-2xl font-bold text-white">
                {item.name}
              </h2>
              <div className="flex items-center flex-wrap gap-2 mt-1">
                <p className="price-num text-xs sm:text-sm text-white/95 font-semibold">
                  PKR {basePrice.toLocaleString()}
                </p>
                {baseCompareAt && (
                  <span className="price-num text-xs text-white/65 line-through">
                    PKR {baseCompareAt.toLocaleString()}
                  </span>
                )}
                {savingsPercent > 0 && (
                  <span className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                    Save {savingsPercent}%
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close customizer"
            className="absolute top-3 right-3 bg-black/60 text-white p-2 rounded-full hover:bg-black/80 transition-colors"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {item.description && (
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">{item.description}</p>
          )}

          {dbVariants.length > 0 ? (
            <div className="space-y-2.5">
              <h3 className="font-display font-bold text-sm sm:text-base text-foreground">
                Available Options &amp; Variants
              </h3>
              <p className="text-xs text-muted-foreground">Select any options you would like to include.</p>
              <div className="space-y-2">
                {dbVariants.map((variant) => {
                  const checked = selectedVariants.some(x => x.name === variant.name);
                  return (
                    <label
                      key={variant.name}
                      className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer border transition-colors ${
                        checked ? 'bg-primary/10 border-primary' : 'bg-secondary/50 hover:bg-secondary border-border'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleVariant(variant)}
                          className="w-4 h-4 rounded accent-primary shrink-0"
                        />
                        <span className="text-foreground font-medium text-sm truncate">{variant.name}</span>
                      </div>
                      <span className="price-num text-primary font-bold text-xs sm:text-sm whitespace-nowrap ml-2">
                        {variant.price > 0 ? `+PKR ${variant.price.toLocaleString()}` : 'Included'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-secondary/60 border border-border text-xs sm:text-sm text-muted-foreground">
              Standard menu preparation at <strong className="price-num text-foreground">PKR {basePrice.toLocaleString()}</strong>.
            </div>
          )}

          <div className="pt-2 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="btn-craft-secondary w-1/3 h-11 text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleComplete}
              className="btn-craft-primary w-2/3 h-11 px-4 text-sm"
            >
              <Check size={16} aria-hidden="true" />
              <span className="price-num truncate">
                Add · PKR {total.toLocaleString()}
                {compareAtTotal ? ` (was ${compareAtTotal.toLocaleString()})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
