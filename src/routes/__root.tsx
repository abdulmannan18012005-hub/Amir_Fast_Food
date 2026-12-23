import { SHOP_PHONE_DISPLAY, SHOP_LAT, SHOP_LNG } from '../lib/shop';
import { createRootRoute, Outlet, useLocation, useRouterState } from '@tanstack/react-router';
import React, { useState, useEffect } from 'react';
const AmirBotDrawer = React.lazy(() => import('../components/chat/AmirBotDrawer').then(m => ({ default: m.AmirBotDrawer })));
const OrderTracker = React.lazy(() => import('../components/orders/OrderTracker').then(m => ({ default: m.OrderTracker })));
const CartDrawer = React.lazy(() => import('../components/cart/CartDrawer').then(m => ({ default: m.CartDrawer })));
import { MobileBottomNav } from '../components/navigation/MobileBottomNav';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import { StorefrontLink } from '../components/navigation/StorefrontLink';
const HeaderSearch = React.lazy(() => import('../components/navigation/HeaderSearch').then(m => ({ default: m.HeaderSearch })));
const CustomerSupportDrawer = React.lazy(() => import('../components/support/CustomerSupportDrawer').then(m => ({ default: m.CustomerSupportDrawer })));
import { CustomerInstallPrompt } from '../components/pwa/CustomerInstallPrompt';
import { getCartSubtotal, updateItemQuantity, removeItem, clearCart, areVariantsEqual } from '../lib/cart';
import { getPublishedLayoutFn, getPublicShopHoursFn } from '../lib/backendApi';
import { normalizeShopHours } from '../lib/shop';
import { PublishedLayoutProvider } from '../lib/layoutContext';
import {
  formatCopyrightText,
  mergeWithLayoutDefaults,
  sanitizeLinkHref,
  sanitizeMediaPath,
  type ContactItemType,
  type FooterSectionId,
  type SocialPlatform,
} from '../lib/layoutContent';
import { Bot, Flame, Headphones, ShoppingBag } from 'lucide-react';
import type { ItemVariant } from '../types';
import '../index.css';

class AmirBotErrorBoundary extends React.Component<
  { children: React.ReactNode; onClose: () => void },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; onClose: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error('[AmirBot] Error caught by boundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-card border border-border rounded-2xl max-w-sm w-full p-6 text-center shadow-2xl space-y-4">
            <div className="w-12 h-12 bg-destructive/10 text-destructive rounded-2xl flex items-center justify-center mx-auto">
              <Bot className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="font-bold text-lg text-foreground">AmirBot Temporarily Unavailable</h3>
            <p className="text-sm text-muted-foreground">
              We encountered an issue opening the assistant. You can continue ordering directly from the menu or call us at <span className="font-semibold text-foreground">{SHOP_PHONE_DISPLAY}</span>.
            </p>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false });
                  this.props.onClose();
                }}
                className="w-full py-2.5 px-4 bg-primary text-primary-foreground font-semibold rounded-xl hover:bg-primary/90 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const Route = createRootRoute({
  staleTime: 0,
  gcTime: 0,
  loader: async () => {
    const [layout, shopHours] = await Promise.all([
      getPublishedLayoutFn(),
      getPublicShopHoursFn(),
    ]);
    return { layout, shopHours };
  },
  component: RootComponent,
});

function FlameBrandEmblem({ imageUrl, alt }: { imageUrl: string; alt: string }) {
  const safeImg = imageUrl ? sanitizeMediaPath(imageUrl, '') : '';
  if (safeImg) {
    return (
      <div className="h-10 w-10 rounded-xl overflow-hidden bg-muted border border-border flex items-center justify-center shrink-0">
        <img
          src={safeImg}
          alt={alt}
          className="h-full w-full object-cover"
          onError={e => {
            e.currentTarget.style.display = 'none';
          }}
        />
      </div>
    );
  }
  return (
    <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-primary text-primary-foreground shadow-sm flex items-center justify-center shrink-0">
      <Flame className="h-5 w-5" aria-hidden="true" />
    </div>
  );
}

function SocialPlatformIcon({ platform }: { platform: SocialPlatform }) {
  if (platform === 'facebook') {
    return <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 8h-3v4h3v12h5v-12h3.642l.358-4h-4v-1.667c0-.955.192-1.333 1.115-1.333h2.885v-5h-3.808c-3.596 0-5.192 1.583-5.192 4.615v3.385z"></path></svg>;
  }
  if (platform === 'whatsapp') {
    return <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"></path></svg>;
  }
  if (platform === 'instagram') {
    return <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>;
  }
  if (platform === 'youtube') {
    return <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z"/><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"/></svg>;
  }
  if (platform === 'x') {
    return <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>;
  }
  if (platform === 'tiktok') {
    return <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.298 0 .595.042.88.124V9.4a6.33 6.33 0 0 0-.88-.06A6.34 6.34 0 0 0 3 15.67 6.34 6.34 0 0 0 15.72 15.67V8.72a8.18 8.18 0 0 0 4.78 1.53V6.8a4.8 4.8 0 0 1-.91-.11z"/></svg>;
  }
  return <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>;
}

function ContactRowIcon({ type }: { type: ContactItemType }) {
  if (type === 'phone') {
    return <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-primary/80 shrink-0"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>;
  }
  if (type === 'email') {
    return <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-primary/80 shrink-0"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>;
  }
  if (type === 'hours') {
    return <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-primary/80 shrink-0"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>;
  }
  return <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 text-primary/80 shrink-0"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"></path><circle cx="12" cy="10" r="3"></circle></svg>;
}

function RootComponent() {
  const loaderData = Route.useLoaderData();
  const layout = React.useMemo(() => mergeWithLayoutDefaults(loaderData?.layout), [loaderData?.layout]);
  const shopHours = React.useMemo(() => normalizeShopHours(loaderData?.shopHours), [loaderData?.shopHours]);
  const location = useLocation();
  const isAdmin = location.pathname.startsWith('/admin');

  const [cartCount, setCartCount] = useState(0);
  const [cartTotal, setCartTotal] = useState(0);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [cartItems, setCartItems] = useState<any[]>([]);

  useEffect(() => {
    const handleStorage = () => {
      try {
        const cart = JSON.parse(localStorage.getItem('cart') || '[]');
        setCartItems(cart);
        setCartCount(cart.reduce((acc: number, item: any) => acc + item.quantity, 0));
        setCartTotal(getCartSubtotal(cart));
      } catch {
        setCartItems([]);
        setCartCount(0);
        setCartTotal(0);
      }
    };
    handleStorage();
    window.addEventListener('storage', handleStorage);
    window.addEventListener('cartUpdated', handleStorage);
    const handleOpenCart = () => setIsCartOpen(true);
    window.addEventListener('openCart', handleOpenCart);

    const handleOpenBot = () => {
      setSupportOpen(false);
      setChatOpen(true);
    };
    window.addEventListener('openAmirBot', handleOpenBot);

    const handleOpenSupport = () => {
      setChatOpen(false);
      setSupportOpen(true);
    };
    window.addEventListener('openCustomerSupport', handleOpenSupport);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      (window as any).__deferredPwaPrompt = e;
      window.dispatchEvent(new Event('pwaPromptReady'));
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('cartUpdated', handleStorage);
      window.removeEventListener('openCart', handleOpenCart);
      window.removeEventListener('openAmirBot', handleOpenBot);
      window.removeEventListener('openCustomerSupport', handleOpenSupport);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  const handleUpdateQuantity = (id: string, variants: ItemVariant[], delta: number) => {
    const item = cartItems.find((i: any) => i.menu_item_id === id && areVariantsEqual(i.variants, variants));
    if (item) {
      updateItemQuantity(id, variants, item.quantity + delta);
    }
  };

  const handleRemoveItem = (id: string, variants: ItemVariant[]) => {
    removeItem(id, variants);
  };

  const handleClearCart = () => {
    clearCart();
    setIsCartOpen(false);
  };

  const handleDrawerAction = (action: 'action:amirbot' | 'action:cart') => {
    if (action === 'action:amirbot') setChatOpen(true);
    else setIsCartOpen(true);
  };

  const { header, footer } = layout;
  const visibleDesktopNav = header.navItems.filter(n => n.visible);
  const visibleFooterCols = footer.menusSectionVisible ? footer.menuColumns.filter(c => c.visible) : [];
  const visibleSocials = footer.socialSectionVisible ? footer.socialLinks.filter(s => s.visible) : [];
  const visibleContacts = footer.contactSectionVisible ? footer.contactItems.filter(c => c.visible) : [];
  const visibleLegalLinks = footer.legalLinks.filter(l => l.visible);

  const renderFooterBlock = (secId: FooterSectionId): React.ReactNode => {
    if (secId === 'brand') {
      if (!footer.brand.visible) return null;
      return (
        <div key="brand" className="space-y-3">
          <StorefrontLink href={footer.brand.logoHref} fallback="/" className="flex items-center gap-2.5 w-fit">
            {footer.brand.showLogo && (
              <FlameBrandEmblem imageUrl={footer.brand.logoImageUrl} alt={footer.brand.logoImageAlt} />
            )}
            <div>
              <span className="font-display text-lg font-bold block leading-tight">{footer.brand.logoTitle}</span>
              {footer.brand.logoSubtitle && (
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-primary block leading-none">{footer.brand.logoSubtitle}</span>
              )}
            </div>
          </StorefrontLink>
          <p className="text-sm text-muted-foreground mt-4">{footer.brand.description}</p>
        </div>
      );
    }

    if (secId === 'menus') {
      if (!footer.menusSectionVisible || visibleFooterCols.length === 0) return null;
      return visibleFooterCols.map(col => (
        <div key={col.id} className="space-y-3">
          <p className="font-display font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-4">{col.title}</p>
          <div className="flex flex-col gap-3 text-sm">
            {col.links.filter(l => l.visible).map(lnk => (
              <StorefrontLink
                key={lnk.id}
                href={lnk.href}
                onAction={handleDrawerAction}
                className="text-left text-muted-foreground hover:text-foreground transition-colors"
              >
                {lnk.label}
              </StorefrontLink>
            ))}
          </div>
        </div>
      ));
    }

    if (secId === 'social') {
      if (!footer.socialSectionVisible || visibleSocials.length === 0) return null;
      return (
        <div key="social" className="space-y-3">
          <p className="font-display font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-4">{footer.socialTitle}</p>
          <div className="flex flex-wrap gap-3">
            {visibleSocials.map(soc => (
              <a
                key={soc.id}
                href={sanitizeLinkHref(soc.url, 'https://www.facebook.com/Amirfastfoodofficial/')}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={soc.label}
                className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all"
              >
                <SocialPlatformIcon platform={soc.platform} />
              </a>
            ))}
          </div>
        </div>
      );
    }

    if (secId === 'contact') {
      if (!footer.contactSectionVisible || visibleContacts.length === 0) return null;
      return (
        <div key="contact" className="space-y-3">
          <p className="font-display font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-4">{footer.contactTitle}</p>
          <div className="flex flex-col gap-3 text-sm text-muted-foreground">
            {visibleContacts.map(cnt => (
              <div key={cnt.id} className="flex items-center gap-2">
                <ContactRowIcon type={cnt.type} />
                {cnt.href ? (
                  <StorefrontLink
                    href={cnt.href}
                    fallback="/locations"
                    onAction={handleDrawerAction}
                    className="hover:text-primary transition-colors"
                  >
                    {cnt.label}
                  </StorefrontLink>
                ) : (
                  <span>{cnt.label}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    return null;
  };

  const activeHeadMeta = useRouterState({
    select: state => {
      const leaf = [...state.matches].reverse().find((m: any) => m?.meta && m.meta.length > 0);
      return leaf?.meta || [];
    },
  });

  useEffect(() => {
    const titleObj = activeHeadMeta.find((m: any) => m?.title);
    if (titleObj?.title) {
      document.title = String(titleObj.title);
    }
    const descObj = activeHeadMeta.find((m: any) => m?.name === 'description');
    if (descObj?.content) {
      let el = document.querySelector('meta[name="description"]');
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('name', 'description');
        document.head.appendChild(el);
      }
      el.setAttribute('content', String(descObj.content));
    }
    const manifestEl = document.querySelector('link[rel="manifest"]');
    if (manifestEl) {
      manifestEl.setAttribute('href', isAdmin ? '/admin.webmanifest' : '/manifest.json');
    }
  }, [activeHeadMeta, isAdmin]);

  return (
    <PublishedLayoutProvider value={layout} shopHours={shopHours}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Restaurant',
            name: layout.site.websiteName,
            image: 'https://amir-fast-food.vercel.app/icons/icon-512.png',
            address: {
              '@type': 'PostalAddress',
              streetAddress: layout.locations.addressText,
              addressLocality: 'Lahore',
              addressCountry: 'PK',
            },
            geo: {
              '@type': 'GeoCoordinates',
              latitude: SHOP_LAT,
              longitude: SHOP_LNG,
            },
            servesCuisine: 'Fast Food, Shawarma, Burgers',
            hasMenu: 'https://amir-fast-food.vercel.app/menu',
            telephone: layout.locations.phoneText || SHOP_PHONE_DISPLAY,
            openingHoursSpecification: [
              {
                '@type': 'OpeningHoursSpecification',
                dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
                opens: shopHours.openTime,
                closes: shopHours.closeTime,
              },
            ],
          }),
        }}
      />
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100] focus:bg-primary focus:text-primary-foreground focus:px-4 focus:py-2 focus:rounded-lg focus:font-bold">Skip to main content</a>

          {/* Public shell: hidden on admin routes */}
          {!isAdmin && (
            <nav aria-label="Main navigation" className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b border-border/80">
              <div className="container flex h-16 items-center justify-between gap-2 min-w-0">
                {header.logoVisible ? (
                  <StorefrontLink
                    href={header.logoHref}
                    fallback="/"
                    className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0"
                  >
                    <FlameBrandEmblem imageUrl={header.logoImageUrl} alt={header.logoImageAlt} />
                    <div className="flex flex-col min-w-0">
                      <span className="font-display text-base sm:text-lg font-extrabold tracking-tight leading-tight truncate text-foreground">
                        {header.logoTitle}
                      </span>
                      {header.logoSubtitle && (
                        <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.18em] text-primary leading-none truncate mt-0.5">
                          {header.logoSubtitle}
                        </span>
                      )}
                    </div>
                  </StorefrontLink>
                ) : <div />}

                <div className="flex items-center gap-1 sm:gap-2.5 lg:gap-4 min-w-0 shrink-0">
                  {visibleDesktopNav.map(item => (
                    <StorefrontLink
                      key={item.id}
                      href={item.href}
                      onAction={handleDrawerAction}
                      className="hidden md:block text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors px-1.5 py-1 rounded-lg [&.active]:text-primary"
                      activeProps={{ 'aria-current': 'page' }}
                    >
                      {item.label}
                    </StorefrontLink>
                  ))}

                  {header.searchVisible && (
                    <React.Suspense fallback={<div className="h-9 w-9" />}><HeaderSearch /></React.Suspense>
                  )}
                  {header.themeToggleVisible && <ThemeSwitcher />}

                  {/* AmirBot button in desktop/tablet header; mobile uses MobileBottomNav to guarantee zero header overflow down to 320px */}
                  {header.botButtonVisible && (
                    <button
                      type="button"
                      onClick={() => {
                        setSupportOpen(false);
                        setChatOpen(prev => !prev);
                      }}
                      className="hidden md:inline-flex relative items-center justify-center h-9 w-9 rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors border border-transparent hover:border-border shrink-0"
                      aria-label={header.botButtonLabel || 'Toggle AmirBot'}
                      title={header.botButtonLabel || 'AmirBot AI Assistant'}
                    >
                      <Bot className="h-[19px] w-[19px]" aria-hidden="true" />
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-emerald-500 rounded-full ring-2 ring-background" />
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="header-customer-support-btn"
                    onClick={() => {
                      setChatOpen(false);
                      setSupportOpen(true);
                    }}
                    aria-label="Open Customer Support"
                    title="Customer Support"
                    className="inline-flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3 rounded-xl border border-border bg-card hover:bg-secondary text-foreground text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                  >
                    <Headphones className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                    <span className="hidden lg:inline">Customer Support</span>
                    <span className="hidden sm:inline lg:hidden">Support</span>
                  </button>

                  {header.customButton.visible && (
                    <StorefrontLink
                      href={header.customButton.href}
                      onAction={handleDrawerAction}
                      className="hidden lg:inline-flex items-center justify-center whitespace-nowrap text-xs font-semibold border border-border bg-secondary hover:bg-secondary/80 text-foreground h-9 rounded-full px-3.5 transition-colors"
                    >
                      {header.customButton.label}
                    </StorefrontLink>
                  )}

                  {/* Cart pill in desktop/tablet header; mobile uses MobileBottomNav with live badge to guarantee zero header overflow */}
                  {header.cartButtonVisible && (
                    header.cartButtonHref === 'action:cart' ? (
                      <button
                        type="button"
                        onClick={() => setIsCartOpen(true)}
                        className="hidden md:inline-flex btn-craft-primary h-9 px-4 text-xs sm:text-sm shrink-0"
                      >
                        <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="price-num">{header.cartButtonLabel} ({cartCount})</span>
                      </button>
                    ) : (
                      <StorefrontLink
                        href={header.cartButtonHref}
                        onAction={handleDrawerAction}
                        className="hidden md:inline-flex btn-craft-primary h-9 px-4 text-xs sm:text-sm shrink-0"
                      >
                        <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="price-num">{header.cartButtonLabel} ({cartCount})</span>
                      </StorefrontLink>
                    )
                  )}
                </div>
              </div>
            </nav>
          )}

          {/* Main Content */}
          <main id="main-content" className={`flex-grow flex flex-col w-full min-w-0 ${isAdmin ? '' : 'pb-[var(--tracker-h,0px)]'}`}>
            <Outlet />
          </main>

          {/* Footer: hidden on admin routes; pb-24 on mobile guarantees MobileBottomNav never covers Terms/Privacy */}
          {!isAdmin && footer.visible && (
            <footer aria-label="Site footer" className="border-t border-border bg-card pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-0">
              <div className="container py-10 sm:py-14">
                <div className={`grid gap-8 grid-cols-1 sm:grid-cols-2 ${visibleFooterCols.length > 1 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
                  {footer.sectionOrder.map(secId => renderFooterBlock(secId))}
                </div>
                {footer.bottomBarVisible && (
                  <div className="mt-8 pt-6 border-t border-border/80 flex flex-col sm:flex-row items-center justify-between gap-4">
                    <p className="text-xs text-muted-foreground text-center sm:text-left">
                      {formatCopyrightText(footer.copyrightText, footer.autoCurrentYear)}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-5 text-xs text-muted-foreground">
                      <button
                        type="button"
                        data-testid="footer-customer-support-btn"
                        onClick={() => {
                          setChatOpen(false);
                          setSupportOpen(true);
                        }}
                        aria-label="Open Customer Support"
                        className="inline-flex items-center gap-1.5 font-semibold text-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md px-1 py-0.5"
                      >
                        <Headphones className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        <span>Customer Support</span>
                      </button>
                      {visibleLegalLinks.map(leg => (
                        <StorefrontLink
                          key={leg.id}
                          href={leg.href}
                          onAction={handleDrawerAction}
                          className="hover:text-primary transition-colors font-medium"
                        >
                          {leg.label}
                        </StorefrontLink>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </footer>
          )}

          {/* Public overlays: hidden on admin routes */}
          {!isAdmin && (
            <>
              <MobileBottomNav
                onOpenCart={() => setIsCartOpen(true)}
                onOpenBot={() => setChatOpen(true)}
              />
              <React.Suspense fallback={null}><OrderTracker /></React.Suspense>
              <CustomerInstallPrompt />
              <React.Suspense fallback={null}>
                <CartDrawer isOpen={isCartOpen} onClose={() => setIsCartOpen(false)} items={cartItems} onUpdateQuantity={handleUpdateQuantity} onRemoveItem={handleRemoveItem} onClearCart={handleClearCart} />
              </React.Suspense>
            </>
          )}

          {/* AmirBot: rendered when open, hidden on admin routes */}
          {chatOpen && !isAdmin && (
            <AmirBotErrorBoundary onClose={() => setChatOpen(false)}>
              <React.Suspense fallback={null}>
                <AmirBotDrawer isOpen={chatOpen} onClose={() => setChatOpen(false)} />
              </React.Suspense>
            </AmirBotErrorBoundary>
          )}

          {/* Customer Support Drawer (separate from AmirBot, hidden on admin routes) */}
          {supportOpen && !isAdmin && (
            <React.Suspense fallback={null}>
              <CustomerSupportDrawer isOpen={supportOpen} onClose={() => setSupportOpen(false)} />
            </React.Suspense>
          )}
        </PublishedLayoutProvider>
  );
}
