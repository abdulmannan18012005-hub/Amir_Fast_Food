import type { ItemVariant } from '../types.js';

export function isDealOrHasVariants(item: { category_id?: string; variants?: ItemVariant[] | null }): boolean {
  return Array.isArray(item?.variants) && item.variants.length > 0;
}

export function getAllAvailableUpgrades(item: { variants?: ItemVariant[] | null }): ItemVariant[] {
  if (!Array.isArray(item?.variants)) return [];
  return item.variants
    .filter(v => v && typeof v.name === 'string' && v.name.trim().length > 0)
    .map(v => ({ name: v.name.trim(), price: Number(v.price) || 0 }));
}
