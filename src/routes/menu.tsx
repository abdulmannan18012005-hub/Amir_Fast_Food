import { createFileRoute, useLoaderData, useNavigate } from '@tanstack/react-router';
import React, { useState, useEffect, useRef } from 'react';
import { ThreeDMenuCard } from '../components/menu/ThreeDMenuCard';
const ItemModal = React.lazy(() => import('../components/menu/ItemModal').then(m => ({ default: m.ItemModal })));
import { getCategories, getMenuItems, getPublishedLayoutFn } from '../lib/backendApi';
import { playSuccessChime } from '../lib/sound';
import { seo } from '../lib/seo';
import { addToCart, buildCartItem } from '../lib/cart';
import { useShopStatus } from '../hooks/useShopStatus';
import { usePublishedLayout } from '../lib/layoutContext';
import { DEFAULT_SITE_LAYOUT } from '../lib/layoutContent';
import { Search, X, Check, Clock } from 'lucide-react';
import type { MenuItem, CartItem } from '../types';

export const Route = createFileRoute('/menu')({
  staleTime: 0,
  gcTime: 0,
  validateSearch: (search: Record<string, unknown>): { q?: string; cat?: string } => {
    const q = typeof search.q === 'string' && search.q.trim() ? search.q.trim() : undefined;
    const cat = typeof search.cat === 'string' && search.cat.trim() ? search.cat.trim() : undefined;
    return { ...(q ? { q } : {}), ...(cat ? { cat } : {}) };
  },
  head: ({ loaderData }) => {
    const m = loaderData?.layout?.menu || DEFAULT_SITE_LAYOUT.menu;
    return seo({
      title: m.seoTitle,
      description: m.seoDescription,
      path: '/menu',
    });
  },
  loader: async () => {
    const [categories, items, layout] = await Promise.all([
      getCategories(),
      getMenuItems({ data: 'all' }),
      getPublishedLayoutFn(),
    ]);
    return { categories, items, layout };
  },
  component: MenuPage,
});

function MenuPage() {
  const { categories, items } = useLoaderData({ from: '/menu' });
  const menuLayout = usePublishedLayout().menu;
  const search = Route.useSearch();
  const navigate = useNavigate();
  const shopStatus = useShopStatus();
  const activeQuery = (search?.q || '').trim();
  const [inlineQuery, setInlineQuery] = useState(activeQuery);

  useEffect(() => {
    setInlineQuery(activeQuery);
  }, [activeQuery]);

  // Sort categories by admin-configured sort_order (deterministic tie-break by name & id)
  const sortedCategories = [...categories].sort((a, b) => {
    const ao = Number.isFinite(Number(a.sort_order)) && Number(a.sort_order) > 0 ? Number(a.sort_order) : 999999;
    const bo = Number.isFinite(Number(b.sort_order)) && Number(b.sort_order) > 0 ? Number(b.sort_order) : 999999;
    if (ao !== bo) return ao - bo;
    const byName = a.name.localeCompare(b.name);
    return byName !== 0 ? byName : String(a.id).localeCompare(String(b.id));
  });

  // Always keep "All Products" pinned first in storefront navigation
  const [activeCategory, setActiveCategory] = useState<string>(search?.cat || 'all');
  const [modalItem, setModalItem] = useState<MenuItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [fixedHeaderHeight, setFixedHeaderHeight] = useState<number>(56);
  const fixedHeaderRef = useRef<HTMLDivElement>(null);
  const fixedHeaderHeightRef = useRef<number>(56);
  fixedHeaderHeightRef.current = fixedHeaderHeight;

  const chipsContainerRef = useRef<HTMLDivElement>(null);
  const isProgrammaticScrollRef = useRef(false);
  const scrollLockTimerRef = useRef<any>(null);
  const activeCategoryRef = useRef<string>(search?.cat || 'all');
  activeCategoryRef.current = activeCategory;
  const rafIdRef = useRef<number | null>(null);

  const showToast = (message: string) => {
    setToastMessage(message);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Sort items strictly transitively: numbered Deals (Deal 1..20) map cleanly to 10..200
  // so they always appear in human numeric order alongside admin-configured sort_order in other categories.
  const extractDealNumber = (name: string): number | null => {
    const match = String(name || '').trim().match(/^deal\s+(\d+)\b/i);
    return match ? Number(match[1]) : null;
  };
  const getEffectiveSortOrder = (item: MenuItem): number => {
    const dealNum = extractDealNumber(item.name);
    if (dealNum !== null) return dealNum * 10;
    return item.sort_order && item.sort_order > 0 ? item.sort_order : 999999;
  };
  const sortedItems = [...items].sort((a, b) => {
    const ao = getEffectiveSortOrder(a);
    const bo = getEffectiveSortOrder(b);
    if (ao !== bo) return ao - bo;
    const byName = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    return byName !== 0 ? byName : String(a.id).localeCompare(String(b.id));
  });

  // Apply live inline search or URL /menu?q=... search filter immediately
  const effectiveQuery = inlineQuery.trim() || activeQuery;
  const visibleItems = effectiveQuery
    ? sortedItems.filter((item) => {
        const q = effectiveQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          (item.description || '').toLowerCase().includes(q) ||
          (item.sub_category || '').toLowerCase().includes(q)
        );
      })
    : sortedItems;

  const visibleCategories = sortedCategories.filter(cat =>
    visibleItems.some(i => i.category_id === cat.id)
  );

  useEffect(() => {
    const el = fixedHeaderRef.current;
    if (!el) return;

    const measure = () => {
      const h = el.offsetHeight || 56;
      setFixedHeaderHeight(h);
      fixedHeaderHeightRef.current = h;
      document.documentElement.style.setProperty('--menu-fixed-h', `${h}px`);
    };

    measure();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(el);
    }

    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);

  useEffect(() => {
    if (activeQuery) return;
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash.replace('#', '');
    const cat = search?.cat || params.get('cat') || hash;
    const targetCat = (cat && sortedCategories.some(c => c.id === cat)) ? cat : '';
    if (targetCat) {
      setTimeout(() => {
        scrollToSection(targetCat, false);
      }, 150);
    }
  }, [activeQuery, search?.cat]);

  const centerChip = (catId: string, smooth = true) => {
    if (!chipsContainerRef.current) return;
    const chipEl = chipsContainerRef.current.querySelector(`[data-chip="${catId}"]`) as HTMLElement | null;
    if (chipEl) {
      const container = chipsContainerRef.current;
      const left = chipEl.offsetLeft - (container.clientWidth / 2) + (chipEl.clientWidth / 2);
      container.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
    }
  };

  const scrollToSection = (catId: string, smooth = true) => {
    const prefersReduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shouldSmooth = smooth && !prefersReduced;

    isProgrammaticScrollRef.current = true;
    setActiveCategory(catId);
    activeCategoryRef.current = catId;
    if (!activeQuery) {
      history.replaceState(null, '', catId === 'all' ? '/menu' : `#${catId}`);
    }
    centerChip(catId, shouldSmooth);

    const headerH = 64;
    const fixedH = fixedHeaderHeightRef.current;
    const targetOffset = headerH + fixedH + 10;

    if (catId === 'all') {
      window.scrollTo({ top: 0, behavior: shouldSmooth ? 'smooth' : 'auto' });
    } else {
      const scrollEl = () => {
        const section = document.getElementById(catId);
        if (section) {
          const rect = section.getBoundingClientRect();
          const targetTop = window.scrollY + rect.top - targetOffset;
          window.scrollTo({ top: Math.max(0, targetTop), behavior: shouldSmooth ? 'smooth' : 'auto' });
          return true;
        }
        return false;
      };
      if (!scrollEl()) {
        setTimeout(scrollEl, 60);
      }
    }

    clearTimeout(scrollLockTimerRef.current);
    const unlock = () => {
      isProgrammaticScrollRef.current = false;
      window.removeEventListener('scrollend', unlock);
    };
    window.addEventListener('scrollend', unlock, { once: true });
    scrollLockTimerRef.current = setTimeout(unlock, 700);
  };

  useEffect(() => {
    if (activeCategory === 'all') return;
    const handleScroll = () => {
      if (isProgrammaticScrollRef.current) return;
      if (rafIdRef.current !== null) return;

      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (isProgrammaticScrollRef.current) return;

        const scrollY = window.scrollY;
        const headerH = 64;
        const fixedH = fixedHeaderHeightRef.current;
        const triggerThreshold = headerH + fixedH + 10;

        const scrollBottom = window.innerHeight + scrollY;
        const docHeight = document.documentElement.scrollHeight;
        if (scrollBottom >= docHeight - 30) {
          const lastCat = visibleCategories[visibleCategories.length - 1];
          if (lastCat && activeCategoryRef.current !== lastCat.id) {
            setActiveCategory(lastCat.id);
            activeCategoryRef.current = lastCat.id;
            centerChip(lastCat.id, true);
          }
          return;
        }

        const firstCat = visibleCategories[0];
        let matchedCat = firstCat ? firstCat.id : 'all';
        for (const cat of visibleCategories) {
          const el = document.getElementById(cat.id);
          if (el) {
            const rect = el.getBoundingClientRect();
            if (rect.top <= triggerThreshold) {
              matchedCat = cat.id;
            } else {
              break;
            }
          }
        }

        if (matchedCat && matchedCat !== activeCategoryRef.current) {
          setActiveCategory(matchedCat);
          activeCategoryRef.current = matchedCat;
          centerChip(matchedCat, true);
        }
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [visibleCategories, activeCategory]);

  const handleAddToCart = (item: MenuItem) => {
    if (Array.isArray(item.variants) && item.variants.length > 0) {
      setModalItem(item);
      return;
    }

    addToCart(buildCartItem(item, [], 1));
    playSuccessChime();
    showToast(`${item.name} added to cart!`);
  };

  const handleModalAdd = (cartItem: CartItem) => {
    addToCart(cartItem);
    setModalItem(null);
    playSuccessChime();
    showToast(`${cartItem.name} added to cart!`);
  };

  const clearSearch = () => {
    setInlineQuery('');
    navigate({ to: '/menu', search: {} });
  };

  const handleInlineSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inlineQuery.trim();
    navigate({ to: '/menu', search: cleaned ? { q: cleaned } : {} });
  };

  return (
    <div
      className="w-full min-w-0 relative"
      style={{ '--menu-fixed-h': `${fixedHeaderHeight}px` } as React.CSSProperties}
    >
      <React.Suspense fallback={null}>
        {modalItem && (
          <ItemModal
            item={modalItem}
            isOpen={Boolean(modalItem)}
            onClose={() => setModalItem(null)}
            onAddToCart={handleModalAdd}
          />
        )}
      </React.Suspense>

      {/* Page Header — aligned strictly to the 1400px global container */}
      <div className="container pt-6 sm:pt-8 pb-4 space-y-4">
        <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
              Freshly Prepared · {visibleItems.length} Items
            </span>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold text-foreground tracking-tight">
              {menuLayout.heading}
            </h1>
            {menuLayout.showSubheading && (
              <p className="text-muted-foreground text-sm sm:text-base max-w-2xl">
                {menuLayout.subheading}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            {/* Inline Quick Search */}
            <form onSubmit={handleInlineSearchSubmit} className="relative flex-1 sm:w-64 lg:w-72">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={inlineQuery}
                onChange={(e) => {
                  const v = e.target.value;
                  setInlineQuery(v);
                  if (!v.trim() && activeQuery) {
                    navigate({ to: '/menu', search: {} });
                  }
                }}
                placeholder="Search burgers, deals, pizza..."
                aria-label="Filter menu items"
                className="w-full h-10 pl-10 pr-9 rounded-full bg-card border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
              />
              {inlineQuery && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear menu search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </form>

            {menuLayout.showHoursBadge && (
              <div
                className={`inline-flex items-center gap-2 px-3.5 h-10 rounded-full text-xs font-semibold border self-start sm:self-auto whitespace-nowrap ${
                  shopStatus.open
                    ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border-amber-500/25'
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{shopStatus.open ? `Open (${shopStatus.hoursDisplay})` : `Closed · Opens ${shopStatus.opensAtLabel}`}</span>
              </div>
            )}
          </div>
        </header>

        {!shopStatus.open && (
          <div role="status" className="p-3.5 bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 rounded-2xl text-xs sm:text-sm font-medium leading-relaxed">
            {shopStatus.closedMessage}
          </div>
        )}

        {effectiveQuery && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-card border border-primary/35 rounded-2xl shadow-sm">
            <div className="flex items-center gap-2 text-sm">
              <Search size={16} className="text-primary shrink-0" aria-hidden="true" />
              <span>
                Showing <strong className="price-num text-foreground">{visibleItems.length}</strong> result{visibleItems.length === 1 ? '' : 's'} for{' '}
                <strong className="text-primary">&ldquo;{effectiveQuery}&rdquo;</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={clearSearch}
              className="btn-craft-secondary h-8 px-3.5 text-xs"
            >
              <X size={13} aria-hidden="true" />
              Clear Search
            </button>
          </div>
        )}
      </div>

      {/* Sticky Category Bar */}
      {visibleCategories.length > 0 && (
        <div
          ref={fixedHeaderRef}
          className="menu-fixed-wrapper sticky top-16 z-40 w-full min-w-0 bg-background/95 backdrop-blur-md border-y border-border/80 shadow-[0_2px_10px_-6px_rgba(28,25,23,0.12)]"
        >
          <nav aria-label="Menu categories" className="menu-chip-bar container py-2.5 relative min-w-0">
            <div
              ref={chipsContainerRef}
              className="flex items-center gap-2 overflow-x-auto overscroll-x-contain snap-x py-0.5 pr-8 scrollbar-hide"
            >
              <button
                type="button"
                data-chip="all"
                aria-current={activeCategory === 'all' ? 'true' : undefined}
                onClick={() => scrollToSection('all')}
                className={`h-9 sm:h-10 px-4 sm:px-5 flex items-center justify-center rounded-full font-semibold text-xs sm:text-sm whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0 select-none ${
                  activeCategory === 'all'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-card text-muted-foreground border border-border hover:bg-secondary hover:text-foreground'
                }`}
              >
                All Products
              </button>
              {visibleCategories.map(cat => (
                <a
                  key={cat.id}
                  href={`#${cat.id}`}
                  data-chip={cat.id}
                  aria-current={activeCategory === cat.id ? 'true' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection(cat.id);
                  }}
                  className={`h-9 sm:h-10 px-4 sm:px-5 flex items-center justify-center rounded-full font-semibold text-xs sm:text-sm whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0 select-none ${
                    activeCategory === cat.id
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'bg-card text-muted-foreground border border-border hover:bg-secondary hover:text-foreground'
                  }`}
                >
                  {cat.name}
                </a>
              ))}
            </div>
            {/* Right-edge scroll affordance fade */}
            <div
              className="pointer-events-none absolute right-4 top-2 bottom-2 w-10 bg-gradient-to-l from-background to-transparent lg:hidden"
              aria-hidden="true"
            />
          </nav>
        </div>
      )}

      {/* Menu Grid — aligned cleanly to 1400px container; 1-col at 320px, 2-col at 350px+, 3-col tablet, 4-col desktop */}
      <div className="container py-6 sm:py-8 space-y-12 pb-14 w-full min-w-0">
        {visibleCategories.length === 0 ? (
          <div className="card-craft text-center py-16 px-6 space-y-4 max-w-lg mx-auto">
            <p className="font-display text-lg font-bold text-foreground">
              {menuLayout.emptySearchTitle} {activeQuery ? `"${activeQuery}"` : ''}
            </p>
            <p className="text-sm text-muted-foreground">{menuLayout.emptySearchSubtitle}</p>
            <button
              type="button"
              onClick={clearSearch}
              className="btn-craft-primary h-11 px-6 text-sm"
            >
              Show Full Menu
            </button>
          </div>
        ) : activeCategory === 'all' ? (
          <section aria-labelledby="h-all-products" className="space-y-5 w-full min-w-0">
            <div className="flex items-center gap-4">
              <h2 id="h-all-products" className="font-display text-xl sm:text-2xl font-extrabold text-foreground tracking-tight">
                All Products
              </h2>
              <div className="h-px bg-border flex-1" />
              <span className="price-num text-xs font-semibold text-muted-foreground">
                {visibleItems.length} items
              </span>
            </div>
            <div className="grid grid-cols-1 min-[350px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {visibleItems.map((item, itemIdx) => (
                <ThreeDMenuCard
                  key={item.id}
                  item={item}
                  onAddToCart={handleAddToCart}
                  priority={itemIdx < 4}
                />
              ))}
            </div>
          </section>
        ) : (
          visibleCategories.map((cat, catIdx) => {
            const catItems = visibleItems.filter(i => i.category_id === cat.id);
            if (catItems.length === 0) return null;
            return (
              <section
                key={cat.id}
                id={cat.id}
                aria-labelledby={`h-${cat.id}`}
                className="space-y-5 w-full min-w-0"
                style={{
                  scrollMarginTop: `calc(4rem + var(--menu-fixed-h, 56px) + 0.75rem)`,
                }}
              >
                <div className="flex items-center gap-4">
                  <h2 id={`h-${cat.id}`} className="font-display text-xl sm:text-2xl font-extrabold text-foreground tracking-tight">
                    {cat.name}
                  </h2>
                  <div className="h-px bg-border flex-1" />
                  <span className="price-num text-xs font-semibold text-muted-foreground">
                    {catItems.length} {catItems.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="grid grid-cols-1 min-[350px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
                  {catItems.map((item, itemIdx) => (
                    <ThreeDMenuCard
                      key={item.id}
                      item={item}
                      onAddToCart={handleAddToCart}
                      priority={catIdx === 0 && itemIdx < 4}
                    />
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>

      {/* Toast Notification (positioned cleanly above mobile bottom nav) */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom)+0.5rem)] md:bottom-6 left-1/2 -translate-x-1/2 z-[80] bg-emerald-700 text-white px-5 py-3 rounded-full shadow-xl font-semibold flex items-center gap-2 text-sm animate-in slide-in-from-bottom-4 fade-in duration-200 max-w-[92vw]"
        >
          <Check className="h-4 w-4 shrink-0 stroke-[3]" aria-hidden="true" />
          <span className="truncate">{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
