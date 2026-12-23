// Auto-generated local storefront photo catalog backed by root photos/ directory.
// Vite bundles and hashes every WebP asset for both local dev/preview and Vercel production.

const RAW_PHOTOS = import.meta.glob('../../photos/**/*.webp', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

const PHOTO_BY_REL: Record<string, string> = Object.fromEntries(
  Object.entries(RAW_PHOTOS).map(([k, v]) => [k.replace(/^\.\.\/\.\.\/photos\//, ''), v])
);

function getPhoto(rel: string): string {
  return PHOTO_BY_REL[rel] || '/placeholder.webp';
}

export const HERO_PHOTO_URL = getPhoto('hero/amir-hero-feast.webp');

const PRODUCT_ID_MAP: Record<string, string> = {
  '069d6704-227b-4e01-a579-22861fe2a564': 'deals/deal-burger-fries-drink.webp',
  '09599913-ceae-4b95-9462-83465ebeeb5f': 'products/bbq-wings.webp',
  '0d42be08-23aa-4f47-b6d9-61ebc593a99a': 'products/chicken-shawarma.webp',
  '0e0c4323-a13f-479d-976b-2c862d1ecd9b': 'products/platter-shawarma.webp',
  '0e23ca07-f21d-4f6f-977f-cd7f74b42c79': 'products/amirs-sp-burger.webp',
  '13765797-d2fc-483c-b01c-57d366868b08': 'products/pizza-chicken-fajita.webp',
  '1485a681-7cb4-4983-ba26-17e8f2ba9bd0': 'products/double-masti-burger.webp',
  '1b5a0b08-3f81-417c-bd0f-047f51ce9c7d': 'deals/deal-sandwich-fries.webp',
  '1d8ff1e6-666e-4cf2-8bb5-5cd142af680b': 'drinks/red-bull.webp',
  '2230ed94-1827-4e8f-abe1-d9855c0fafb1': 'products/pizza-crown-crust.webp',
  '2748a320-278a-4803-b38d-6f6acb357331': 'categories/cat-burgers.webp',
  '2826939b-5480-4ace-9d76-baf96a2e6152': 'deals/deal-pizza-burger-feast.webp',
  '28585170-4a10-433d-a880-36d6bec95043': 'products/club-sandwich.webp',
  '2af6cc06-1472-46e0-b9a8-5216dbe7eb03': 'products/double-patty-cheese-burger.webp',
  '2f4be40c-43ea-421a-99aa-16214f5bce3e': 'products/chicken-grill-burger-special.webp',
  '30723e53-a24b-42cc-a281-a0a7225cfa6b': 'products/chicken-grilled-sandwich.webp',
  '34204380-bc2a-49ab-b610-5de198f6e10e': 'deals/deal-burger-fries-drink.webp',
  '3c1f1d30-01da-4c89-a873-55b2b951b5ca': 'products/nuggets-6pc.webp',
  '3d76d5e0-dd81-45ee-86b5-624eb26db51b': 'drinks/coke-family.webp',
  '405cca59-d314-410f-941a-7aaba2562a9b': 'products/pizza-crown-crust.webp',
  '4136ef68-72cf-4c8b-ac48-3c9a4e9d7f96': 'products/bbq-paratha.webp',
  '4e8f4df8-e937-45c3-b835-d6f7fb849e8d': 'products/chicken-shawarma.webp',
  '4fad832a-ca43-4451-a9ec-9404b7f67ccd': 'deals/deal-wings-fries.webp',
  '505fb7b3-231b-4d73-bef9-9b32d494b2d4': 'products/chicken-patty-cheese-burger.webp',
  '57321bdc-2c7a-4242-85e6-30c87f684ad0': 'products/oven-baked-pasta.webp',
  '59cb313c-be03-4882-bfa6-444542300e39': 'products/chicken-patty-burger.webp',
  '5a36c6da-7028-4a20-b0e1-788b12e81984': 'products/hot-shot.webp',
  '60dd00a3-32dd-4994-b677-c4e055e9ff05': 'products/chicken-grill-burger.webp',
  '68c6c5e3-c0a1-4d63-bf51-f89bf82ee026': 'products/reg-french-fries.webp',
  '6a007077-4526-4aac-829f-1659520db079': 'products/chicken-shawarma.webp',
  '6c054e59-3478-4d36-9d38-171bd11404a6': 'products/bbq-paratha.webp',
  '6cb3b744-1817-489d-aa26-ce6d114c59ae': 'deals/deal-multi-pizza.webp',
  '71e66e2e-428c-40df-ba2e-1f485d5306fa': 'products/full-wings.webp',
  '71ed36d7-03c9-4ccd-90a9-06221ebc4b67': 'products/pizza-malai-boti.webp',
  '7350f592-5e9a-4df6-9d81-bb5f60bac9ed': 'products/pizza-malai-boti.webp',
  '7e4611e4-c803-4766-9c37-dabd64bd7476': 'products/chicken-chapli-burger.webp',
  '7fecedd6-f4ab-4d47-ae7d-8081e8605346': 'products/zinger-burger.webp',
  '80d610da-3d6a-4fbb-ac87-e9d962d952a9': 'products/pizza-chicken-fajita.webp',
  '84e72bc8-f2e6-4c37-9a46-45d48e09ed69': 'deals/deal-burger-fries-drink.webp',
  '856f536d-380a-4bf4-b5f7-3cbf2fa04a8a': 'drinks/water-bottle.webp',
  '870a62cf-f484-4055-86ab-b8ab90900b97': 'products/loaded-fries.webp',
  '8a08450e-5433-4f69-8c4a-4a915107a20c': 'deals/deal-pizza-drink.webp',
  '907cfab2-acfb-4f98-a25c-66b27239165d': 'products/pizza-chicken-fajita.webp',
  '91078dd1-db21-467a-b08a-86a895bc4fe2': 'products/nuggets-6pc.webp',
  '910d624a-36ab-45b9-b2a0-77d49cc21a0f': 'products/chicken-grill-burger-special.webp',
  '92ae29f8-5faa-4ee3-a040-6776c3ce83ee': 'products/loaded-fries.webp',
  '98d86a04-5d01-4056-b0c6-ee605ba2ddbb': 'deals/deal-pizza-drink.webp',
  '9b3b1451-6e3c-45b1-bf3b-96b0a0f6840a': 'products/family-french-fries.webp',
  '9ea4582d-0072-4683-8d7e-0374307fc32b': 'products/pizza-amir-special.webp',
  'a1701921-634b-4646-9302-bc46605dc2c5': 'products/pizza-chicken-supreme.webp',
  'a30a937a-c136-4d32-99e8-877ba157847e': 'products/pizza-burger.webp',
  'a82dea3f-2f10-4826-ba34-c214e881e42e': 'deals/deal-pizza-burger-feast.webp',
  'a947740b-57d8-4128-950e-794bf0013e85': 'products/oven-baked-pasta.webp',
  'a963e723-d2c2-4b24-94e8-1a3f7b93cc92': 'products/pizza-amir-special.webp',
  'aaac3c59-76ae-48a1-9f21-f7f817f3ceb5': 'deals/deal-burger-fries-drink.webp',
  'ad547719-5683-41ea-b5a9-12057ca36f78': 'drinks/water-bottle.webp',
  'ae615420-6e02-4e93-b73b-cc379e6f84f3': 'deals/deal-burger-roll-fries.webp',
  'b442183f-f38f-408c-abcb-2fa57f48b0cf': 'products/pizza-malai-boti.webp',
  'b5a5365d-6c9f-4e32-82cd-e37ee9c82888': 'products/pizza-crown-crust.webp',
  'b6334e1d-cfff-47b9-b845-84206f65fcf3': 'deals/deal-multi-pizza-large.webp',
  'b6b09498-40be-4377-b7b4-feffcca7efe5': 'drinks/coke-bottle.webp',
  'b710fdf4-89bf-4a31-87bd-01ef1f3c5195': 'products/chicken-piece.webp',
  'b95052dd-691c-4385-8776-8f229b665279': 'products/pizza-chicken-supreme.webp',
  'bd7fa24d-a06a-4e71-bcae-b4ec6f0047ea': 'products/kabab-paratha.webp',
  'be69182c-4d80-41e8-869c-864c3da64384': 'products/zinger-shawarma.webp',
  'c1da67c6-afaf-47ae-8c9c-8833d1d5fdbb': 'products/pizza-chicken-supreme.webp',
  'c4ae5dc1-56cd-4f9c-93cf-225767763cae': 'deals/deal-multi-pizza.webp',
  'ce1b741b-ebb5-4005-9c52-ed57f63b6d3e': 'products/bbq-paratha.webp',
  'd53b4e83-0b85-4481-a2e2-62e919354f6e': 'products/bbq-burger.webp',
  'dc4b8dad-e220-4e71-8859-86cbb6b27dbb': 'products/twister-roll.webp',
  'dcb7c5c9-8c98-4258-a06e-eefceec6501c': 'products/hot-wings-6pcs.webp',
  'e19492ea-e885-4c4d-9fcd-fc8e8540df1d': 'products/double-masti-burger.webp',
  'e4a8a20e-5168-4f4d-97b0-0ca5c6f53538': 'products/pizza-chicken-tikka.webp',
  'ef53faeb-32d6-4a03-a417-6abbaabad58c': 'drinks/coke-reg-nr.webp',
  'f04fa421-8daf-4dc1-8a13-854bade9087e': 'products/pizza-amir-special.webp',
  'f0b2c737-7985-4a93-9d32-e954d0145a37': 'products/pizza-chicken-tikka.webp',
  'f1b0b5f0-2878-4b58-b354-fe8bac09c6a4': 'drinks/coke-family.webp',
  'f7a473c7-99bc-48f0-a79a-c5f095d6bea2': 'deals/deal-pizza-drink.webp',
  'f891e86a-f4cc-4c37-9c7a-c4a6d6e1b5f4': 'products/pizza-chicken-tikka.webp',
  'fc5f40e6-69ba-4835-a9d8-ef2a109f7833': 'products/chicken-shawarma.webp',
};

const PRODUCT_NAME_MAP: Record<string, string> = {
  'amir special - large': 'products/pizza-amir-special.webp',
  'amir special - medium': 'products/pizza-amir-special.webp',
  'amir special - small': 'products/pizza-amir-special.webp',
  'amir\'s sp burger': 'products/amirs-sp-burger.webp',
  'b.b.q burger': 'products/bbq-burger.webp',
  'b.b.q paratha': 'products/bbq-paratha.webp',
  'b.b.q wings': 'products/bbq-wings.webp',
  'chicken chapli burger': 'products/chicken-chapli-burger.webp',
  'chicken fajitta - large': 'products/pizza-chicken-fajita.webp',
  'chicken fajitta - medium': 'products/pizza-chicken-fajita.webp',
  'chicken fajitta - small': 'products/pizza-chicken-fajita.webp',
  'chicken grill burger': 'products/chicken-grill-burger.webp',
  'chicken grill burger special': 'products/chicken-grill-burger-special.webp',
  'chicken grilled sandwich': 'products/chicken-grilled-sandwich.webp',
  'chicken patty': 'products/chicken-patty-burger.webp',
  'chicken patty cheese': 'products/chicken-patty-cheese-burger.webp',
  'chicken piece': 'products/chicken-piece.webp',
  'chicken shawarma - large': 'products/chicken-shawarma.webp',
  'chicken shawarma - medium': 'products/chicken-shawarma.webp',
  'chicken shawarma - small': 'products/chicken-shawarma.webp',
  'chicken supreme - large': 'products/pizza-chicken-supreme.webp',
  'chicken supreme - medium': 'products/pizza-chicken-supreme.webp',
  'chicken supreme - small': 'products/pizza-chicken-supreme.webp',
  'chicken tikka - large': 'products/pizza-chicken-tikka.webp',
  'chicken tikka - medium': 'products/pizza-chicken-tikka.webp',
  'chicken tikka - small': 'products/pizza-chicken-tikka.webp',
  'club sandwich': 'products/club-sandwich.webp',
  'coke 0.5l': 'drinks/coke-bottle.webp',
  'coke 1.5l': 'drinks/coke-family.webp',
  'coke 2.25l': 'drinks/coke-family.webp',
  'coke reg.nr': 'drinks/coke-reg-nr.webp',
  'crown crust - large': 'products/pizza-crown-crust.webp',
  'crown crust - medium': 'products/pizza-crown-crust.webp',
  'crown crust - small': 'products/pizza-crown-crust.webp',
  'deal 1': 'deals/deal-burger-fries-drink.webp',
  'deal 10': 'deals/deal-pizza-burger-feast.webp',
  'deal 11': 'deals/deal-burger-roll-fries.webp',
  'deal 12': 'deals/deal-multi-pizza.webp',
  'deal 13': 'categories/cat-burgers.webp',
  'deal 14': 'deals/deal-pizza-drink.webp',
  'deal 15': 'deals/deal-burger-fries-drink.webp',
  'deal 16': 'deals/deal-pizza-drink.webp',
  'deal 17': 'deals/deal-multi-pizza.webp',
  'deal 18': 'deals/deal-multi-pizza-large.webp',
  'deal 19': 'deals/deal-pizza-burger-feast.webp',
  'deal 2': 'deals/deal-wings-fries.webp',
  'deal 20': 'deals/deal-burger-fries-drink.webp',
  'deal 3': 'deals/deal-sandwich-fries.webp',
  'deal 4': 'products/bbq-paratha.webp',
  'deal 5': 'products/double-masti-burger.webp',
  'deal 6': 'deals/deal-burger-fries-drink.webp',
  'deal 7': 'deals/deal-pizza-drink.webp',
  'deal 8': 'products/chicken-grill-burger-special.webp',
  'deal 9': 'products/nuggets-6pc.webp',
  'double patty + cheese': 'products/double-patty-cheese-burger.webp',
  'duble masti burger': 'products/double-masti-burger.webp',
  'family french fries': 'products/family-french-fries.webp',
  'full wings': 'products/full-wings.webp',
  'hot shot': 'products/hot-shot.webp',
  'hot wings (6pcs)': 'products/hot-wings-6pcs.webp',
  'kabab paratha': 'products/kabab-paratha.webp',
  'loaded fries - large': 'products/loaded-fries.webp',
  'loaded fries - small': 'products/loaded-fries.webp',
  'malai boti - large': 'products/pizza-malai-boti.webp',
  'malai boti - medium': 'products/pizza-malai-boti.webp',
  'malai boti - small': 'products/pizza-malai-boti.webp',
  'malai boti shawarma': 'products/chicken-shawarma.webp',
  'nugets (6pc)': 'products/nuggets-6pc.webp',
  'oven baked pasta - large': 'products/oven-baked-pasta.webp',
  'oven baked pasta - small': 'products/oven-baked-pasta.webp',
  'pizza burger': 'products/pizza-burger.webp',
  'plater shawarma': 'products/platter-shawarma.webp',
  'red bull rg': 'drinks/red-bull.webp',
  'reg french fries': 'products/reg-french-fries.webp',
  'tikka boti shawarma': 'products/bbq-paratha.webp',
  'twister roll': 'products/twister-roll.webp',
  'water 0.5l': 'drinks/water-bottle.webp',
  'water 1.5l': 'drinks/water-bottle.webp',
  'zinger burger': 'products/zinger-burger.webp',
  'zinger shawarma': 'products/zinger-shawarma.webp',
};

const CATEGORY_MAP: Record<string, string> = {
  'cat_burgers': 'categories/cat-burgers.webp',
  'cat_chicken': 'categories/cat-chicken.webp',
  'cat_deals': 'categories/cat-deals.webp',
  'cat_drinks': 'categories/cat-drinks.webp',
  'cat_pizza': 'categories/cat-pizza.webp',
  'cat_sandwiches_fries': 'categories/cat-sandwiches-fries.webp',
  'cat_shawarma': 'categories/cat-shawarma.webp',
  'cat_specials': 'categories/cat-specials.webp',
};

const HIGHLIGHT_MAP: Record<string, string> = {
  'classic shawarma': 'highlights/classic-shawarma.webp',
  'combos': 'highlights/combo-deals.webp',
  'smash burger': 'highlights/smash-burger.webp',
};

const CONTAIN_FIT_PATHS = new Set<string>([
  'drinks/coke-family.webp',
  'drinks/water-bottle.webp',
]);

function isAdminCloudinaryUpload(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return trimmed.startsWith('https://res.cloudinary.com/') && !trimmed.includes('](');
}

export interface ResolvedPhoto {
  src: string;
  fit: 'cover' | 'contain';
}

export function resolveProductPhoto(item: {
  id?: string;
  menu_item_id?: string;
  name?: string;
  category_id?: string;
  image_url?: string | null;
}): ResolvedPhoto {
  // Preserve dynamic Cloudinary uploads created by the admin
  if (isAdminCloudinaryUpload(item.image_url)) {
    return { src: item.image_url!.trim(), fit: 'cover' };
  }
  const stableId = item.id || item.menu_item_id || '';
  const relById = stableId ? PRODUCT_ID_MAP[stableId] : undefined;
  const normName = String(item.name || '').trim().toLowerCase();
  const relByName = normName ? PRODUCT_NAME_MAP[normName] : undefined;
  const relByCat = item.category_id ? CATEGORY_MAP[item.category_id] : undefined;
  const rel = relById || relByName || relByCat || 'hero/amir-hero-feast.webp';
  return {
    src: getPhoto(rel),
    fit: CONTAIN_FIT_PATHS.has(rel) ? 'contain' : 'cover',
  };
}

export function resolveCategoryPhoto(categoryId: string, fallbackUrl?: string | null): string {
  if (isAdminCloudinaryUpload(fallbackUrl)) return fallbackUrl!.trim();
  const rel = CATEGORY_MAP[categoryId] || 'categories/cat-deals.webp';
  return getPhoto(rel);
}

export function resolveHighlightPhoto(title: string, fallbackUrl?: string | null): string {
  if (isAdminCloudinaryUpload(fallbackUrl)) return fallbackUrl!.trim();
  const key = String(title || '').trim().toLowerCase();
  if (HIGHLIGHT_MAP[key]) return getPhoto(HIGHLIGHT_MAP[key]);
  if (key.includes('shawarma')) return getPhoto('highlights/classic-shawarma.webp');
  if (key.includes('burger')) return getPhoto('highlights/smash-burger.webp');
  if (key.includes('combo') || key.includes('deal')) return getPhoto('highlights/combo-deals.webp');
  return getPhoto('hero/amir-hero-feast.webp');
}

export function resolveHeroPhoto(configuredUrl?: string | null): string {
  if (isAdminCloudinaryUpload(configuredUrl)) return configuredUrl!.trim();
  return HERO_PHOTO_URL;
}
