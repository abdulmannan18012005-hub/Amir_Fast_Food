import { useCartCount } from '../../lib/cart';
import { usePublishedLayout } from '../../lib/layoutContext';
import { StorefrontLink } from './StorefrontLink';
import { Home, UtensilsCrossed, MapPin, Compass, ShoppingBag, Bot, FileText, Info } from 'lucide-react';

function pickMobileIcon(href: string) {
  const path = href.split(/[?#]/)[0];
  if (path === '/') return Home;
  if (path === '/menu') return UtensilsCrossed;
  if (path === '/locations') return MapPin;
  if (path === '/terms' || path === '/privacy') return FileText;
  if (path.startsWith('http')) return Compass;
  return Info;
}

export function MobileBottomNav({
  onOpenCart,
  onOpenBot,
}: {
  onOpenCart: () => void;
  onOpenBot: () => void;
}) {
  const cartCount = useCartCount();
  const header = usePublishedLayout().header;
  const configuredMobile = header.navItems.filter(item => item.visible && item.showOnMobile);

  // Ensure Locations is always reachable on mobile without exceeding 3 link tabs
  const hasLocations = configuredMobile.some(item => item.href === '/locations');
  const locationsNavItem = !hasLocations
    ? header.navItems.find(item => item.visible && item.href === '/locations')
    : null;
  const mobileItems = locationsNavItem
    ? [...configuredMobile, locationsNavItem]
    : configuredMobile;

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-card/95 backdrop-blur-md text-card-foreground border-t border-border shadow-[0_-4px_20px_-6px_rgba(28,25,23,0.12)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex justify-around items-center h-16 px-1">
        {mobileItems.map(item => {
          const Icon = pickMobileIcon(item.href);
          return (
            <StorefrontLink
              key={item.id}
              href={item.href}
              className="flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground transition-colors [&.active]:text-primary [&.active]:font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              activeProps={{ 'aria-current': 'page' }}
            >
              <Icon className="h-[19px] w-[19px]" aria-hidden="true" />
              <span className="text-[10px] sm:text-[11px] mt-1 font-medium truncate max-w-full">
                {item.label}
              </span>
            </StorefrontLink>
          );
        })}

        {header.cartButtonVisible && (
          header.cartButtonHref === 'action:cart' ? (
            <button
              type="button"
              onClick={onOpenCart}
              aria-label={`Open cart (${cartCount} items)`}
              className="relative flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="relative">
                <ShoppingBag className="h-[19px] w-[19px]" aria-hidden="true" />
                {cartCount > 0 && (
                  <span className="price-num absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 bg-primary text-primary-foreground text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] sm:text-[11px] mt-1 font-medium truncate max-w-full">
                {header.cartButtonLabel || 'Cart'}
              </span>
            </button>
          ) : (
            <StorefrontLink
              href={header.cartButtonHref}
              className="relative flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="relative">
                <ShoppingBag className="h-[19px] w-[19px]" aria-hidden="true" />
                {cartCount > 0 && (
                  <span className="price-num absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 bg-primary text-primary-foreground text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] sm:text-[11px] mt-1 font-medium truncate max-w-full">
                {header.cartButtonLabel || 'Cart'}
              </span>
            </StorefrontLink>
          )
        )}

        {header.botButtonVisible && (
          <button
            type="button"
            onClick={onOpenBot}
            aria-label="Open AmirBot AI Assistant"
            className="flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <div className="relative">
              <Bot className="h-[19px] w-[19px]" aria-hidden="true" />
              <span className="absolute -top-0.5 -right-1 w-2 h-2 bg-emerald-500 rounded-full ring-2 ring-card" />
            </div>
            <span className="text-[10px] sm:text-[11px] mt-1 font-medium truncate max-w-full">
              AmirBot
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
