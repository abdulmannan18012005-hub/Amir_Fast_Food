import { getSupabaseServer } from '../lib/supabase.js';
import { UserFacingError, toSafeError } from '../lib/errors.js';
import {
  DEFAULT_SITE_LAYOUT,
  mergeWithLayoutDefaults,
  validateAdminDestinationInput,
  type LayoutPageKey,
  type SiteLayoutConfig,
} from '../lib/layoutContent.js';
import { formatShopHoursDisplay, syncHoursStringInText, type ShopOperatingHours } from '../lib/shop.js';
import { getConfiguredShopHours, registerShopHoursInvalidator } from './shopSettings.js';
import { getKnowledgeJson, normalizeAndValidateImageInput, writeKnowledgeJson } from './menu.js';

const LAYOUT_TABLE = 'site_layout_content';
const LAYOUT_ROW_ID = 'main';
const KNOWLEDGE_DRAFT_KEY = 'site_layout_draft';
const KNOWLEDGE_PUBLISHED_KEY = 'site_layout_published';
const LAYOUT_CACHE_TTL_MS = 15_000;

let _publishedLayoutCache: { data: SiteLayoutConfig; expiresAt: number } | null = null;
let _publishedLayoutInFlight: Promise<SiteLayoutConfig> | null = null;

export function invalidatePublishedLayoutCache(): void {
  _publishedLayoutCache = null;
  _publishedLayoutInFlight = null;
}

registerShopHoursInvalidator(invalidatePublishedLayoutCache);

function isMissingLayoutTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

async function readLayoutStorage(): Promise<{
  draft: SiteLayoutConfig;
  published: SiteLayoutConfig;
  updatedAt: string | null;
  publishedAt: string | null;
  storageMode: 'table' | 'knowledge';
}> {
  const supabase = getSupabaseServer();
  try {
    const { data, error } = await supabase
      .from(LAYOUT_TABLE)
      .select('draft_content, published_content, updated_at, published_at')
      .eq('id', LAYOUT_ROW_ID)
      .maybeSingle();

    if (!error) {
      if (data) {
        return {
          draft: mergeWithLayoutDefaults(data.draft_content),
          published: mergeWithLayoutDefaults(data.published_content),
          updatedAt: data.updated_at || null,
          publishedAt: data.published_at || null,
          storageMode: 'table',
        };
      }
      return {
        draft: mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT),
        published: mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT),
        updatedAt: null,
        publishedAt: null,
        storageMode: 'table',
      };
    }

    if (!isMissingLayoutTableError(error)) {
      console.error('[layout] read table error:', error);
    }
  } catch (err) {
    console.error('[layout] unexpected read error:', err);
  }

  const [rawDraft, rawPublished] = await Promise.all([
    getKnowledgeJson<Record<string, any> | null>(KNOWLEDGE_DRAFT_KEY, null),
    getKnowledgeJson<Record<string, any> | null>(KNOWLEDGE_PUBLISHED_KEY, null),
  ]);

  return {
    draft: mergeWithLayoutDefaults(rawDraft || rawPublished || DEFAULT_SITE_LAYOUT),
    published: mergeWithLayoutDefaults(rawPublished || DEFAULT_SITE_LAYOUT),
    updatedAt: null,
    publishedAt: null,
    storageMode: 'knowledge',
  };
}

function assertValidUrlField(
  rawValue: unknown,
  fieldLabel: string,
  options: { allowEmpty?: boolean; allowActions?: boolean; allowContactSchemes?: boolean; externalOnly?: boolean } = {}
) {
  if (rawValue === undefined) return;
  const err = validateAdminDestinationInput(String(rawValue ?? ''), options);
  if (err) {
    throw new UserFacingError(`${fieldLabel}: ${err}`, 'validation');
  }
}

function assertRawLayoutInputsValid(rawLayout: Record<string, any>) {
  if (rawLayout.header && typeof rawLayout.header === 'object') {
    assertValidUrlField(rawLayout.header.logoHref, 'Header logo link');
    assertValidUrlField(rawLayout.header.cartButtonHref, 'Header cart button link', { allowActions: true });
    assertValidUrlField(rawLayout.header.customButton?.href, 'Header custom button link', { allowActions: true });
    if (Array.isArray(rawLayout.header.navItems)) {
      rawLayout.header.navItems.forEach((item: any, idx: number) => {
        assertValidUrlField(item?.href, `Header link #${idx + 1}`, { allowActions: true });
      });
    }
  }
  if (rawLayout.home && typeof rawLayout.home === 'object') {
    assertValidUrlField(rawLayout.home.primaryCtaHref, 'Home primary CTA link', { allowActions: true });
    assertValidUrlField(rawLayout.home.secondaryCtaHref, 'Home secondary CTA link', { allowActions: true });
    assertValidUrlField(rawLayout.home.ctaButtonHref, 'Home bottom CTA link', { allowActions: true });
    assertValidUrlField(rawLayout.home.ctaSecondaryButtonHref, 'Home bottom secondary CTA link', {
      allowEmpty: true,
      allowActions: true,
    });
  }
  if (rawLayout.footer && typeof rawLayout.footer === 'object') {
    assertValidUrlField(rawLayout.footer.brand?.logoHref, 'Footer brand link');
    if (Array.isArray(rawLayout.footer.menuColumns)) {
      rawLayout.footer.menuColumns.forEach((col: any) => {
        if (Array.isArray(col?.links)) {
          col.links.forEach((lnk: any) => {
            assertValidUrlField(lnk?.href, `Footer menu link "${lnk?.label || 'item'}"`, {
              allowActions: true,
              allowContactSchemes: true,
            });
          });
        }
      });
    }
    if (Array.isArray(rawLayout.footer.socialLinks)) {
      rawLayout.footer.socialLinks.forEach((soc: any) => {
        assertValidUrlField(soc?.url, `Social link "${soc?.label || 'item'}"`, { externalOnly: true });
      });
    }
    if (Array.isArray(rawLayout.footer.contactItems)) {
      rawLayout.footer.contactItems.forEach((cnt: any) => {
        assertValidUrlField(cnt?.href, `Contact link "${cnt?.label || 'item'}"`, {
          allowEmpty: true,
          allowContactSchemes: true,
        });
      });
    }
    if (Array.isArray(rawLayout.footer.legalLinks)) {
      rawLayout.footer.legalLinks.forEach((leg: any) => {
        assertValidUrlField(leg?.href, `Bottom legal link "${leg?.label || 'item'}"`);
      });
    }
  }
  if (rawLayout.locations && typeof rawLayout.locations === 'object') {
    assertValidUrlField(rawLayout.locations.mapDestinationUrl, 'Google Maps directions URL', { externalOnly: true });
    assertValidUrlField(rawLayout.locations.primaryCtaHref, 'Location CTA link', { allowActions: true });
  }
  if (rawLayout.highlights && typeof rawLayout.highlights === 'object') {
    assertValidUrlField(rawLayout.highlights.promoBannerHref, 'Highlights promo banner link', { allowActions: true });
  }
  if (rawLayout.cart && typeof rawLayout.cart === 'object') {
    assertValidUrlField(rawLayout.cart.emptyCtaHref, 'Cart empty CTA link');
    assertValidUrlField(rawLayout.cart.checkoutButtonHref, 'Cart checkout button link');
  }
  if (rawLayout.checkout && typeof rawLayout.checkout === 'object') {
    assertValidUrlField(rawLayout.checkout.emptyCtaHref, 'Checkout empty CTA link');
  }
  if (rawLayout.chat && typeof rawLayout.chat === 'object') {
    assertValidUrlField(rawLayout.chat.menuButtonHref, 'Chat page menu CTA link');
  }
}

async function validateAndNormalizeLayout(rawLayout: SiteLayoutConfig): Promise<SiteLayoutConfig> {
  assertRawLayoutInputsValid(rawLayout as unknown as Record<string, any>);
  const normalized = mergeWithLayoutDefaults(rawLayout);

  const mediaChecks: Array<{ current: string; def: string; apply: (u: string) => void }> = [
    { current: normalized.home.heroImageUrl, def: DEFAULT_SITE_LAYOUT.home.heroImageUrl, apply: u => { normalized.home.heroImageUrl = u; } },
    { current: normalized.header.logoImageUrl, def: '', apply: u => { normalized.header.logoImageUrl = u; } },
    { current: normalized.footer.brand.logoImageUrl, def: '', apply: u => { normalized.footer.brand.logoImageUrl = u; } },
    { current: normalized.site.defaultLogoUrl, def: '', apply: u => { normalized.site.defaultLogoUrl = u; } },
  ];

  for (const item of mediaChecks) {
    if (item.current && item.current !== item.def) {
      item.apply(await normalizeAndValidateImageInput(item.current, true));
    }
  }

  return normalized;
}

async function persistLayoutStorage(nextState: {
  draft: SiteLayoutConfig;
  published: SiteLayoutConfig;
  markPublished?: boolean;
}): Promise<{ updatedAt: string; publishedAt: string | null; storageMode: 'table' | 'knowledge' }> {
  const supabase = getSupabaseServer();
  const nowIso = new Date().toISOString();

  try {
    const existingRes = await supabase
      .from(LAYOUT_TABLE)
      .select('published_at')
      .eq('id', LAYOUT_ROW_ID)
      .maybeSingle();

    if (!existingRes.error) {
      const publishedAt = nextState.markPublished ? nowIso : existingRes.data?.published_at || null;
      const { error: upsertErr } = await supabase.from(LAYOUT_TABLE).upsert(
        {
          id: LAYOUT_ROW_ID,
          draft_content: nextState.draft,
          published_content: nextState.published,
          updated_at: nowIso,
          published_at: publishedAt,
        },
        { onConflict: 'id' }
      );
      if (upsertErr) throw new Error(upsertErr.message);
      return { updatedAt: nowIso, publishedAt, storageMode: 'table' };
    }

    if (!isMissingLayoutTableError(existingRes.error)) {
      throw new Error(existingRes.error.message);
    }
  } catch (err: any) {
    if (!isMissingLayoutTableError(err)) {
      throw new UserFacingError(toSafeError(err, 'Failed to save website layout settings.'), 'validation');
    }
  }

  await writeKnowledgeJson(KNOWLEDGE_DRAFT_KEY, nextState.draft);
  if (nextState.markPublished) {
    await writeKnowledgeJson(KNOWLEDGE_PUBLISHED_KEY, nextState.published);
  }
  return {
    updatedAt: nowIso,
    publishedAt: nextState.markPublished ? nowIso : null,
    storageMode: 'knowledge',
  };
}

function applyShopHoursToLayout(layout: SiteLayoutConfig, hours: ShopOperatingHours): SiteLayoutConfig {
  const display = formatShopHoursDisplay(hours);
  return {
    ...layout,
    locations: {
      ...layout.locations,
      hoursText: display,
    },
    footer: {
      ...layout.footer,
      contactItems: layout.footer.contactItems.map(item =>
        item.type === 'hours' ? { ...item, label: display } : item
      ),
    },
    terms: {
      ...layout.terms,
      sections: layout.terms.sections.map(sec => ({
        ...sec,
        body: syncHoursStringInText(sec.body, hours),
      })),
    },
  };
}

export async function getPublishedLayout(): Promise<SiteLayoutConfig> {
  const now = Date.now();
  if (_publishedLayoutCache && now < _publishedLayoutCache.expiresAt) {
    return _publishedLayoutCache.data;
  }
  if (_publishedLayoutInFlight) {
    return _publishedLayoutInFlight;
  }

  const req = (async () => {
    try {
      const [state, shopHours] = await Promise.all([readLayoutStorage(), getConfiguredShopHours()]);
      const enriched = applyShopHoursToLayout(state.published, shopHours);
      _publishedLayoutCache = {
        data: enriched,
        expiresAt: Date.now() + LAYOUT_CACHE_TTL_MS,
      };
      return enriched;
    } catch (err) {
      console.error('[getPublishedLayout] fallback to default:', err);
      return mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT);
    } finally {
      _publishedLayoutInFlight = null;
    }
  })();

  _publishedLayoutInFlight = req;
  return req;
}

export async function getAdminLayout() {
  return readLayoutStorage();
}

export async function saveLayoutDraft(draft: SiteLayoutConfig) {
  if (!draft || typeof draft !== 'object') {
    throw new UserFacingError('Invalid layout configuration payload.', 'validation');
  }
  const cleanDraft = await validateAndNormalizeLayout(draft);
  const current = await readLayoutStorage();
  const meta = await persistLayoutStorage({
    draft: cleanDraft,
    published: current.published,
    markPublished: false,
  });
  return { draft: cleanDraft, published: current.published, ...meta };
}

export async function publishLayout(draft?: SiteLayoutConfig) {
  const current = await readLayoutStorage();
  const toPublish = draft ? await validateAndNormalizeLayout(draft) : current.draft;
  const meta = await persistLayoutStorage({
    draft: toPublish,
    published: toPublish,
    markPublished: true,
  });
  invalidatePublishedLayoutCache();
  return { draft: toPublish, published: toPublish, ...meta };
}

export async function resetLayoutPageDefault(pageKey: LayoutPageKey | 'all', publishImmediately = false) {
  const current = await readLayoutStorage();
  const validKeys = Object.keys(DEFAULT_SITE_LAYOUT) as LayoutPageKey[];

  let nextDraft: SiteLayoutConfig;
  if (pageKey === 'all') {
    nextDraft = mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT);
  } else if (validKeys.includes(pageKey)) {
    nextDraft = mergeWithLayoutDefaults({
      ...current.draft,
      [pageKey]: structuredClone(DEFAULT_SITE_LAYOUT[pageKey]),
    });
  } else {
    throw new UserFacingError('Unknown layout page key.', 'validation');
  }

  const nextPublished = publishImmediately ? nextDraft : current.published;
  const meta = await persistLayoutStorage({
    draft: nextDraft,
    published: nextPublished,
    markPublished: publishImmediately,
  });
  if (publishImmediately) {
    invalidatePublishedLayoutCache();
  }
  return { draft: nextDraft, published: nextPublished, ...meta };
}
