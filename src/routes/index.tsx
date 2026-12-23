import { createFileRoute, Link } from '@tanstack/react-router';
import { seo } from '../lib/seo';
import React from 'react';
import { getCategories, getCategoryImagesFn, getHighlightsFn, getPublishedLayoutFn } from '../lib/backendApi';
import { useShopStatus } from '../hooks/useShopStatus';
import { usePublishedLayout } from '../lib/layoutContext';
import { DEFAULT_SITE_LAYOUT, type HomeSectionId } from '../lib/layoutContent';
import { StorefrontLink } from '../components/navigation/StorefrontLink';
import {
  HERO_PHOTO_URL,
  resolveCategoryPhoto,
  resolveHeroPhoto,
  resolveHighlightPhoto,
} from '../lib/photoCatalog';
import { ArrowRight, MapPin, Clock, Sparkles, UtensilsCrossed } from 'lucide-react';

export const Route = createFileRoute('/')({
  staleTime: 0,
  gcTime: 0,
  component: Index,
  head: ({ loaderData }) => {
    const h = loaderData?.layout?.home || DEFAULT_SITE_LAYOUT.home;
    const s = seo({ title: h.seoTitle, description: h.seoDescription, path: '/' });
    return {
      meta: s.meta,
      links: [
        ...s.links,
        { rel: 'preload', as: 'image', href: resolveHeroPhoto(h.heroImageUrl), fetchPriority: 'high' },
      ],
    };
  },
  loader: async () => {
    const [categories, categoryImages, highlights, layout] = await Promise.all([
      getCategories(),
      getCategoryImagesFn(),
      getHighlightsFn(),
      getPublishedLayoutFn(),
    ]);
    return { categories, categoryImages, highlights, layout };
  },
});

function CtaActionLink({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  return (
    <StorefrontLink href={href} fallback="/menu" className={className}>
      {children}
    </StorefrontLink>
  );
}

function Index() {
  const { categories, categoryImages, highlights } = Route.useLoaderData();
  const publishedLayout = usePublishedLayout();
  const h = publishedLayout.home;
  const hlConfig = publishedLayout.highlights;
  const shopStatus = useShopStatus();

  const sortedCategories = [...categories].sort((a, b) => {
    const ao = Number.isFinite(Number(a.sort_order)) && Number(a.sort_order) > 0 ? Number(a.sort_order) : 999999;
    const bo = Number.isFinite(Number(b.sort_order)) && Number(b.sort_order) > 0 ? Number(b.sort_order) : 999999;
    if (ao !== bo) return ao - bo;
    const byName = a.name.localeCompare(b.name);
    return byName !== 0 ? byName : String(a.id).localeCompare(String(b.id));
  });

  const activeHighlights = [...highlights]
    .filter(item => item.is_available !== false)
    .sort((a, b) => (Number(a.sort_order) || 999) - (Number(b.sort_order) || 999));

  const heroSrc = resolveHeroPhoto(h.heroImageUrl);
  const cleanHeroHeading = String(h.heroHeading || 'The flavor that finds you').replace(/\.\s*$/, '').trim();

  const renderSection = (secId: HomeSectionId) => {
    if (secId === 'hero') {
      if (!h.heroVisible) return null;
      return (
        <section
          key="hero"
          className="relative w-full min-w-0 bg-background pt-5 pb-12 sm:pt-8 sm:pb-16 lg:py-16 overflow-x-clip"
        >
          <div className="container">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 sm:gap-10 lg:gap-12 items-center">
              {/* Mobile-first appetizing food showcase visible immediately above the fold */}
              <div className="lg:col-span-6 lg:order-2">
                <div className="relative rounded-2xl sm:rounded-3xl overflow-hidden border border-border/80 shadow-[0_20px_50px_-20px_rgba(28,25,23,0.28)] bg-surface-dark aspect-[16/10] lg:aspect-[16/11]">
                  <img
                    src={heroSrc}
                    alt={h.heroImageAlt || 'Amir Fast Food fresh shawarma, crispy zinger burger, and golden fries'}
                    width={1440}
                    height={810}
                    onError={(e) => {
                      e.currentTarget.src = HERO_PHOTO_URL;
                    }}
                    className="w-full h-full object-cover object-center"
                    fetchPriority="high"
                    decoding="async"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A1614]/70 via-transparent to-transparent pointer-events-none" />
                  <div className="absolute top-3 left-3 sm:top-4 sm:left-4">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold backdrop-blur-md border shadow-sm ${
                        shopStatus.open
                          ? 'bg-[#1A1614]/80 text-emerald-300 border-emerald-400/35'
                          : 'bg-[#1A1614]/80 text-amber-200 border-amber-400/35'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${shopStatus.open ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                      {shopStatus.open ? 'Open Now' : `Opens ${shopStatus.opensAtLabel} PKT`}
                    </span>
                  </div>
                  <div className="absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-4 flex items-center justify-between gap-2 text-white">
                    <span className="text-xs sm:text-sm font-semibold tracking-tight drop-shadow">
                      Freshly Prepared in Kakazai, Lahore
                    </span>
                    <span className="text-[11px] sm:text-xs font-medium text-white/90 bg-black/45 backdrop-blur-sm px-2.5 py-1 rounded-full border border-white/15 whitespace-nowrap">
                      {h.etaBadgeText}
                    </span>
                  </div>
                </div>
              </div>

              {/* Editorial Brand Copy & Actions */}
              <div className="lg:col-span-6 lg:order-1 flex flex-col min-w-0">
                <div className="inline-flex items-center gap-2.5 mb-3.5 sm:mb-5">
                  <span className="h-0.5 w-8 bg-primary rounded-full" aria-hidden="true" />
                  <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
                    {h.heroEyebrow}
                  </span>
                </div>

                <h1 className="font-display text-4xl sm:text-5xl md:text-6xl xl:text-[4.25rem] font-extrabold tracking-[-0.03em] text-foreground leading-[1.06] mb-4 sm:mb-5">
                  {cleanHeroHeading}
                  <span className="text-primary">.</span>
                </h1>

                <p className="text-base sm:text-lg text-muted-foreground leading-relaxed mb-6 sm:mb-8 max-w-xl">
                  {h.heroSubheading}
                </p>

                <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
                  <CtaActionLink
                    href={h.primaryCtaHref}
                    className="btn-craft-primary w-full sm:w-auto h-12 sm:h-13 px-7 sm:px-8 text-sm sm:text-base"
                  >
                    <span>{h.primaryCtaLabel}</span>
                    <ArrowRight className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                  </CtaActionLink>
                  <CtaActionLink
                    href={h.secondaryCtaHref}
                    className="btn-craft-secondary w-full sm:w-auto h-12 sm:h-13 px-7 sm:px-8 text-sm sm:text-base"
                  >
                    <UtensilsCrossed className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>{h.secondaryCtaLabel}</span>
                  </CtaActionLink>
                </div>

                <div className="mt-6 pt-5 border-t border-border/80 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs sm:text-sm text-muted-foreground font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                    {h.locationBadgeText}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                    {shopStatus.hoursDisplay} PKT
                  </span>
                </div>

                {!shopStatus.open && (
                  <div
                    role="status"
                    className="mt-4 max-w-xl p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-medium leading-relaxed"
                  >
                    {shopStatus.closedMessage}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      );
    }

    if (secId === 'categories') {
      if (!h.categoriesVisible) return null;
      return (
        <section
          key="categories"
          className="py-12 sm:py-16 lg:py-20 bg-card border-y border-border w-full min-w-0"
        >
          <div className="container min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 sm:mb-11">
              <div>
                <span className="text-xs font-bold text-primary uppercase tracking-[0.18em]">
                  {h.categoriesEyebrow}
                </span>
                <h2 className="font-display text-2xl sm:text-4xl font-extrabold text-foreground tracking-tight mt-1.5">
                  {h.categoriesHeading}
                </h2>
              </div>
              <Link
                to="/menu"
                preload="intent"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline w-fit"
              >
                <span>Browse Full Menu</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-5">
              {sortedCategories.map(cat => (
                <Link
                  key={cat.id}
                  to="/menu"
                  hash={cat.id}
                  preload="intent"
                  className="group card-craft card-craft-hover overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden bg-secondary relative">
                    <img
                      src={resolveCategoryPhoto(cat.id, categoryImages[cat.id])}
                      alt={cat.name}
                      width={480}
                      height={360}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.src = HERO_PHOTO_URL;
                      }}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="p-3 sm:p-4 flex items-center justify-between gap-2 flex-1">
                    <div className="min-w-0">
                      <h3 className="font-display font-bold text-sm sm:text-base text-foreground truncate group-hover:text-primary transition-colors">
                        {cat.name}
                      </h3>
                      <p className="text-[11px] sm:text-xs text-muted-foreground truncate mt-0.5">
                        {hlConfig.categorySubtitles[cat.id] || hlConfig.fallbackSubtitle}
                      </p>
                    </div>
                    <span className="h-7 w-7 rounded-full bg-secondary text-foreground group-hover:bg-primary group-hover:text-primary-foreground flex items-center justify-center shrink-0 transition-colors">
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      );
    }

    if (secId === 'highlights') {
      if (!h.highlightsVisible || activeHighlights.length === 0) return null;
      return (
        <section key="highlights" className="container py-12 sm:py-16 lg:py-20 w-full min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 sm:mb-11">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary uppercase tracking-[0.18em]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {h.highlightsEyebrow}
              </span>
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold text-foreground tracking-tight mt-1.5">
                {h.highlightsHeading}
              </h2>
            </div>
          </div>

          <div className="grid gap-4 sm:gap-6 grid-cols-1 sm:grid-cols-3">
            {activeHighlights.map((hl) => (
              <Link
                key={hl.id}
                to="/menu"
                preload="intent"
                className="group relative overflow-hidden rounded-2xl sm:rounded-3xl bg-surface-dark border border-border/60 aspect-[4/3] sm:aspect-[4/4] shadow-sm hover:shadow-xl transition-all duration-300 block"
              >
                <img
                  src={resolveHighlightPhoto(hl.title, hl.image_url)}
                  alt={hl.title}
                  width={600}
                  height={600}
                  onError={(e) => {
                    e.currentTarget.src = HERO_PHOTO_URL;
                  }}
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  loading="lazy"
                  decoding="async"
                />
                {hl.offer_badge && (
                  <div className="absolute top-3.5 left-3.5 z-10 bg-primary text-primary-foreground text-xs font-bold px-3 py-1 rounded-full shadow-md">
                    {hl.offer_badge}
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#1A1614]/95 via-[#1A1614]/35 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-5 sm:p-6 flex flex-col justify-end">
                  <h3 className="font-display text-lg sm:text-xl font-bold text-white line-clamp-1">
                    {hl.title}
                  </h3>
                  <p className="mt-1.5 text-xs sm:text-sm text-white/80 line-clamp-2 min-h-[2.5rem] leading-relaxed">
                    {hl.description}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      );
    }

    if (secId === 'cta') {
      if (!h.ctaVisible) return null;
      return (
        <section key="cta" className="container pb-14 sm:pb-20 pt-2 w-full min-w-0">
          <div className="relative overflow-hidden rounded-3xl bg-surface-dark text-[#FAF7F2] p-8 sm:p-12 md:p-16 text-center shadow-xl border border-white/10">
            <div
              className="absolute -top-24 -right-24 w-72 h-72 rounded-full opacity-25 blur-3xl pointer-events-none"
              style={{ backgroundColor: 'hsl(var(--primary))' }}
              aria-hidden="true"
            />
            <div
              className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full opacity-15 blur-3xl pointer-events-none"
              style={{ backgroundColor: 'hsl(var(--primary))' }}
              aria-hidden="true"
            />
            <div className="relative z-10 max-w-xl mx-auto">
              <span className="inline-block text-xs font-bold uppercase tracking-[0.2em] text-amber-300/90 mb-3">
                Fast Delivery · Kakazai, Lahore
              </span>
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
                {h.ctaHeading}
              </h2>
              <p className="mt-3 text-[#FAF7F2]/80 text-sm sm:text-base leading-relaxed">
                {h.ctaSubheading}
              </p>
              <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
                <CtaActionLink
                  href={h.ctaButtonHref}
                  className="btn-craft-primary h-12 sm:h-13 px-8 text-sm sm:text-base w-full sm:w-auto"
                >
                  <span>{h.ctaButtonLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </CtaActionLink>
              </div>
            </div>
          </div>
        </section>
      );
    }

    return null;
  };

  return (
    <>
      {hlConfig.promoBannerEnabled && hlConfig.promoBannerText.trim() && (
        <div className="bg-primary text-primary-foreground text-center px-4 py-2 text-xs sm:text-sm font-semibold">
          <CtaActionLink href={hlConfig.promoBannerHref || '/menu'} className="hover:underline">
            {hlConfig.promoBannerText}
          </CtaActionLink>
        </div>
      )}
      {h.sectionOrder.map(secId => renderSection(secId))}
    </>
  );
}
