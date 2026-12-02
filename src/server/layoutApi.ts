import { createServerFn } from '@tanstack/react-start';
import { requireAdmin } from './auth';
import { toSafeError, UserFacingError } from './errors';
import { getKnowledgeJson, normalizeAndValidateImageInput, writeKnowledgeJson } from './menu';
import { getSupabaseServer } from '../lib/supabase';
import {
  DEFAULT_SITE_LAYOUT,
  mergeWithLayoutDefaults,
  validateAdminDestinationInput,
  type LayoutPageKey,
  type SiteLayoutConfig,
} from '../lib/layoutContent';
import { formatShopHoursDisplay, syncHoursStringInText, type ShopOperatingHours } from '../lib/shop';
import { getConfiguredShopHours, registerShopHoursInvalidator } from './shopSettings';

const LAYOUT_TABLE = 'site_layout_content';
const LAYOUT_ROW_ID = 'main';
const KNOWLEDGE_DRAFT_KEY = 'site_layout_draft';
const KNOWLEDGE_PUBLISHED_KEY = 'site_layout_published';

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
      console.error('[layoutApi] read table error:', error);
    }
  } catch (err) {
    console.error('[layoutApi] unexpected read error:', err);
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
  const hdr = rawLayout.header;
  if (hdr && typeof hdr === 'object') {
    assertValidUrlField(hdr.logoHref, 'Header logo destination');
    assertValidUrlField(hdr.cartButtonHref, 'Header cart button link', { allowActions: true });
    if (hdr.customButton && typeof hdr.customButton === 'object') {
      assertValidUrlField(hdr.customButton.href, 'Header custom button link', { allowActions: true });
    }
    if (Array.isArray(hdr.navItems)) {
      hdr.navItems.forEach((n: any, idx: number) => {
        if (n && typeof n === 'object') {
          assertValidUrlField(n.href, `Header navigation item #${idx + 1}`, { allowActions: true });
        }
      });
    }
  }

  const ftr = rawLayout.footer;
  if (ftr && typeof ftr === 'object') {
    if (ftr.brand && typeof ftr.brand === 'object') {
      assertValidUrlField(ftr.brand.logoHref, 'Footer logo destination');
    }
    if (Array.isArray(ftr.menuColumns)) {
      ftr.menuColumns.forEach((col: any, ci: number) => {
        if (col && Array.isArray(col.links)) {
          col.links.forEach((lnk: any, li: number) => {
            if (lnk && typeof lnk === 'object') {
              assertValidUrlField(lnk.href, `Footer menu #${ci + 1} link #${li + 1}`, {
                allowActions: true,
                allowContactSchemes: true,
              });
            }
          });
        }
      });
    }
    if (Array.isArray(ftr.socialLinks)) {
      ftr.socialLinks.forEach((soc: any, idx: number) => {
        if (soc && typeof soc === 'object') {
          assertValidUrlField(soc.url, `Footer social link #${idx + 1}`, { externalOnly: true });
        }
      });
    }
    if (Array.isArray(ftr.contactItems)) {
      ftr.contactItems.forEach((cnt: any, idx: number) => {
        if (cnt && typeof cnt === 'object') {
          assertValidUrlField(cnt.href, `Footer contact item #${idx + 1}`, {
            allowEmpty: true,
            allowActions: true,
            allowContactSchemes: true,
          });
        }
      });
    }
    if (Array.isArray(ftr.legalLinks)) {
      ftr.legalLinks.forEach((leg: any, idx: number) => {
        if (leg && typeof leg === 'object') {
          assertValidUrlField(leg.href, `Footer legal link #${idx + 1}`, { allowActions: true });
        }
      });
    }
  }

  const h = rawLayout.home;
  if (h && typeof h === 'object') {
    assertValidUrlField(h.primaryCtaHref, 'Home primary CTA link', { allowActions: true });
    assertValidUrlField(h.secondaryCtaHref, 'Home secondary CTA link', { allowActions: true });
    assertValidUrlField(h.ctaButtonHref, 'Home bottom CTA link', { allowActions: true });
  }

  const hl = rawLayout.highlights;
  if (hl && typeof hl === 'object' && hl.promoBannerEnabled) {
    assertValidUrlField(hl.promoBannerHref, 'Promo banner link', { allowActions: true });
  }

  const loc = rawLayout.locations;
  if (loc && typeof loc === 'object') {
    assertValidUrlField(loc.primaryCtaHref, 'Locations primary CTA link', { allowActions: true });
    if (loc.mapDestinationUrl !== undefined) {
      assertValidUrlField(loc.mapDestinationUrl, 'Map Location Link', { externalOnly: true });
    }
  }
}

async function validateAndNormalizeLayout(rawLayout: unknown): Promise<SiteLayoutConfig> {
  if (!rawLayout || typeof rawLayout !== 'object') {
    throw new UserFacingError('Invalid layout configuration payload.', 'validation');
  }
  assertRawLayoutInputsValid(rawLayout as Record<string, any>);

  const merged = mergeWithLayoutDefaults(rawLayout);

  const mediaChecks: Array<{ current: string; def: string; apply: (u: string) => void }> = [
    {
      current: merged.home.heroImageUrl,
      def: DEFAULT_SITE_LAYOUT.home.heroImageUrl,
      apply: url => { merged.home.heroImageUrl = url; },
    },
    {
      current: merged.header.logoImageUrl,
      def: '',
      apply: url => { merged.header.logoImageUrl = url; },
    },
    {
      current: merged.footer.brand.logoImageUrl,
      def: '',
      apply: url => { merged.footer.brand.logoImageUrl = url; },
    },
    {
      current: merged.site.defaultLogoUrl,
      def: '',
      apply: url => { merged.site.defaultLogoUrl = url; },
    },
  ];

  for (const item of mediaChecks) {
    if (item.current && item.current !== item.def) {
      item.apply(await normalizeAndValidateImageInput(item.current, true));
    }
  }

  return merged;
}

async function persistLayoutStorage(params: {
  draft: SiteLayoutConfig;
  published: SiteLayoutConfig;
  markPublished?: boolean;
}): Promise<{ updatedAt: string; publishedAt: string | null; storageMode: 'table' | 'knowledge' }> {
  const supabase = getSupabaseServer();
  const nowIso = new Date().toISOString();

  try {
    const existing = await supabase
      .from(LAYOUT_TABLE)
      .select('published_at')
      .eq('id', LAYOUT_ROW_ID)
      .maybeSingle();

    if (!existing.error) {
      const nextPublishedAt = params.markPublished
        ? nowIso
        : existing.data?.published_at || nowIso;

      const { error: upsertErr } = await supabase.from(LAYOUT_TABLE).upsert(
        {
          id: LAYOUT_ROW_ID,
          draft_content: params.draft,
          published_content: params.published,
          updated_at: nowIso,
          published_at: nextPublishedAt,
        },
        { onConflict: 'id' }
      );

      if (!upsertErr) {
        return { updatedAt: nowIso, publishedAt: nextPublishedAt, storageMode: 'table' };
      }
      if (!isMissingLayoutTableError(upsertErr)) {
        throw new Error(upsertErr.message);
      }
    } else if (!isMissingLayoutTableError(existing.error)) {
      throw new Error(existing.error.message);
    }
  } catch (err: any) {
    if (!isMissingLayoutTableError(err)) {
      throw err;
    }
  }

  await writeKnowledgeJson(KNOWLEDGE_DRAFT_KEY, params.draft);
  if (params.markPublished) {
    await writeKnowledgeJson(KNOWLEDGE_PUBLISHED_KEY, params.published);
  }
  return { updatedAt: nowIso, publishedAt: params.markPublished ? nowIso : null, storageMode: 'knowledge' };
}

const LAYOUT_CACHE_TTL_MS = 15000;
let _publishedLayoutCache: { data: SiteLayoutConfig; expiresAt: number } | null = null;
let _publishedLayoutInFlight: Promise<SiteLayoutConfig> | null = null;

export function invalidatePublishedLayoutCache(): void {
  _publishedLayoutCache = null;
  _publishedLayoutInFlight = null;
}

registerShopHoursInvalidator(invalidatePublishedLayoutCache);

function applyShopHoursToLayout(layout: SiteLayoutConfig, hours: ShopOperatingHours): SiteLayoutConfig {
  const formattedHours = formatShopHoursDisplay(hours);
  const syncedLocationsHours = syncHoursStringInText(layout.locations.hoursText || formattedHours, hours);
  const nextLocationsHours = /Every day,/i.test(syncedLocationsHours)
    ? syncedLocationsHours
    : formattedHours;

  const nextSections = (layout.terms?.sections || []).map((sec) => {
    if (sec.id === 'terms_hours' || /Operational Hours/i.test(sec.title)) {
      return {
        ...sec,
        body: syncHoursStringInText(sec.body, hours),
      };
    }
    return sec;
  });

  const nextContactItems = (layout.footer?.contactItems || []).map((item) => {
    if (item.type === 'hours') {
      const synced = syncHoursStringInText(item.label, hours);
      return {
        ...item,
        label: /Every day,|AM|PM/i.test(synced) ? synced : `${formattedHours} (PKT)`,
      };
    }
    return item;
  });

  return {
    ...layout,
    footer: {
      ...layout.footer,
      contactItems: nextContactItems,
    },
    locations: {
      ...layout.locations,
      hoursText: nextLocationsHours,
    },
    terms: {
      ...layout.terms,
      sections: nextSections,
    },
  };
}

export const getPublishedLayoutFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SiteLayoutConfig> => {
    const now = Date.now();
    if (_publishedLayoutCache && now < _publishedLayoutCache.expiresAt) {
      return _publishedLayoutCache.data;
    }
    if (_publishedLayoutInFlight) {
      return _publishedLayoutInFlight;
    }

    const req = (async () => {
      try {
        const [state, shopHours] = await Promise.all([
          readLayoutStorage(),
          getConfiguredShopHours(),
        ]);
        const enriched = applyShopHoursToLayout(state.published, shopHours);
        _publishedLayoutCache = {
          data: enriched,
          expiresAt: Date.now() + LAYOUT_CACHE_TTL_MS,
        };
        return enriched;
      } catch (err) {
        console.error('[getPublishedLayoutFn] fallback to default:', err);
        return mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT);
      } finally {
        _publishedLayoutInFlight = null;
      }
    })();

    _publishedLayoutInFlight = req;
    return req;
  }
);

export const getAdminLayoutFn = createServerFn({ method: 'POST' })
  .validator((data: { pin?: string }) => data)
  .handler(async ({ data }) => {
    try {
      await requireAdmin(data?.pin);
      return await readLayoutStorage();
    } catch (err: any) {
      throw new Error(toSafeError(err));
    }
  });

export const saveLayoutDraftFn = createServerFn({ method: 'POST' })
  .validator((data: { pin?: string; draft: SiteLayoutConfig }) => data)
  .handler(async ({ data }) => {
    try {
      await requireAdmin(data?.pin);
      if (!data?.draft || typeof data.draft !== 'object') {
        throw new UserFacingError('Invalid layout configuration payload.', 'validation');
      }
      const cleanDraft = await validateAndNormalizeLayout(data.draft);
      const current = await readLayoutStorage();
      const meta = await persistLayoutStorage({
        draft: cleanDraft,
        published: current.published,
        markPublished: false,
      });
      return {
        draft: cleanDraft,
        published: current.published,
        ...meta,
      };
    } catch (err: any) {
      throw new Error(toSafeError(err));
    }
  });

export const publishLayoutFn = createServerFn({ method: 'POST' })
  .validator((data: { pin?: string; draft?: SiteLayoutConfig }) => data)
  .handler(async ({ data }) => {
    try {
      await requireAdmin(data?.pin);
      const current = await readLayoutStorage();
      const toPublish = data?.draft
        ? await validateAndNormalizeLayout(data.draft)
        : current.draft;
      const meta = await persistLayoutStorage({
        draft: toPublish,
        published: toPublish,
        markPublished: true,
      });
      invalidatePublishedLayoutCache();
      return {
        draft: toPublish,
        published: toPublish,
        ...meta,
      };
    } catch (err: any) {
      throw new Error(toSafeError(err));
    }
  });

export const resetLayoutPageDefaultFn = createServerFn({ method: 'POST' })
  .validator((data: { pin?: string; pageKey: LayoutPageKey | 'all'; publishImmediately?: boolean }) => data)
  .handler(async ({ data }) => {
    try {
      await requireAdmin(data?.pin);
      const current = await readLayoutStorage();
      const validKeys = Object.keys(DEFAULT_SITE_LAYOUT) as LayoutPageKey[];

      let nextDraft: SiteLayoutConfig;
      if (data.pageKey === 'all') {
        nextDraft = mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT);
      } else if (validKeys.includes(data.pageKey)) {
        nextDraft = mergeWithLayoutDefaults({
          ...current.draft,
          [data.pageKey]: structuredClone(DEFAULT_SITE_LAYOUT[data.pageKey]),
        });
      } else {
        throw new UserFacingError('Unknown layout page key.', 'validation');
      }

      const publishNow = Boolean(data.publishImmediately);
      const nextPublished = publishNow ? nextDraft : current.published;
      const meta = await persistLayoutStorage({
        draft: nextDraft,
        published: nextPublished,
        markPublished: publishNow,
      });
      if (publishNow) {
        invalidatePublishedLayoutCache();
      }
      return {
        draft: nextDraft,
        published: nextPublished,
        ...meta,
      };
    } catch (err: any) {
      throw new Error(toSafeError(err));
    }
  });
