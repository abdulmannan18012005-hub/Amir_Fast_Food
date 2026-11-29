import { useCartCount } from '../../lib/cart';
import { usePublishedLayout } from '../../lib/layoutContext';
import { StorefrontLink } from './StorefrontLink';
import { Home, Menu, MapPin, Compass, ShoppingCart, MessageSquare, FileText, Info } from 'lucide-react';

function pickMobileIcon(href: string) {
  const path = href.split(/[?#]/)[0];
  if (path === '/') return Home;
  if (path === '/menu') return Menu;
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
  const mobileItems = header.navItems.filter(item => item.visible && item.showOnMobile);

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-card text-card-foreground border-t border-border pb-[env(safe-area-inset-bottom)]">
      <div className="flex justify-around items-center h-16 px-1">
        {mobileItems.map(item => {
          const Icon = pickMobileIcon(item.href);
          return (
            <StorefrontLink
              key={item.id}
              href={item.href}
              className="flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground [&.active]:text-primary"
              activeProps={{ 'aria-current': 'page' }}
            >
              <Icon size={20} />
              <span className="text-[11px] mt-1 font-medium truncate max-w-full">{item.label}</span>
            </StorefrontLink>
          );
        })}

        {header.cartButtonVisible && (
          header.cartButtonHref === 'action:cart' ? (
            <button
              type="button"
              onClick={onOpenCart}
              className="relative flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground"
            >
              <div className="relative">
                <ShoppingCart size={20} />
                {cartCount > 0 && (
                  <span className="absolute -top-2 -right-2 bg-primary text-primary-foreground text-xs font-bold w-4 h-4 rounded-full flex items-center justify-center">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="text-[11px] mt-1 font-medium truncate max-w-full">{header.cartButtonLabel || 'Cart'}</span>
            </button>
          ) : (
            <StorefrontLink
              href={header.cartButtonHref}
              className="relative flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground"
            >
              <div className="relative">
                <ShoppingCart size={20} />
                {cartCount > 0 && (
                  <span className="absolute -top-2 -right-2 bg-primary text-primary-foreground text-xs font-bold w-4 h-4 rounded-full flex items-center justify-center">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="text-[11px] mt-1 font-medium truncate max-w-full">{header.cartButtonLabel || 'Cart'}</span>
            </StorefrontLink>
          )
        )}

        {header.botButtonVisible && (
          <button
            type="button"
            onClick={onOpenBot}
            className="flex flex-col items-center justify-center flex-1 min-w-0 h-full px-1 text-muted-foreground hover:text-foreground"
          >
            <div className="relative">
              <MessageSquare size={20} />
              <span className="absolute -top-1 -right-1 bg-red-500 w-2 h-2 rounded-full animate-ping"></span>
              <span className="absolute -top-1 -right-1 bg-red-500 w-2 h-2 rounded-full"></span>
            </div>
            <span className="text-[11px] mt-1 font-medium truncate max-w-full">AmirBot</span>
          </button>
        )}
      </div>
    </div>
  );
}
