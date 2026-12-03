import {
  SHOP_ADDRESS,
  SHOP_HOURS_DISPLAY,
  SHOP_LAT,
  SHOP_LNG,
  SHOP_PHONE_DISPLAY,
  SHOP_WHATSAPP,
} from './shop.js';

export type HomeSectionId = 'hero' | 'categories' | 'highlights' | 'cta';
export type FooterSectionId = 'brand' | 'menus' | 'social' | 'contact';
export type SocialPlatform = 'facebook' | 'whatsapp' | 'instagram' | 'tiktok' | 'youtube' | 'x' | 'website';
export type ContactItemType = 'phone' | 'email' | 'address' | 'hours' | 'custom';

export interface PublicPageRouteOption {
  id: string;
  label: string;
  path: string;
  description: string;
}

/**
 * Centralized registry of registered public storefront routes from the router tree.
 * Never include /admin or token-gated order tracker routes.
 */
export const PUBLIC_PAGE_REGISTRY: PublicPageRouteOption[] = [
  { id: 'home', label: 'Home', path: '/', description: 'Landing page with categories & highlights' },
  { id: 'menu', label: 'Menu', path: '/menu', description: 'Full food & deals catalog' },
  { id: 'locations', label: 'Location & Hours', path: '/locations', description: 'Branch address, hours & map' },
  { id: 'cart', label: 'Cart', path: '/cart', description: 'Shopping cart page' },
  { id: 'checkout', label: 'Checkout', path: '/checkout', description: 'Delivery & payment checkout' },
  { id: 'chat', label: 'AmirBot Assistant', path: '/chat', description: 'AI ordering assistant page' },
  { id: 'terms', label: 'Terms and Conditions', path: '/terms', description: 'Terms of service & policies' },
  { id: 'privacy', label: 'Privacy Policy', path: '/privacy', description: 'Privacy & data handling policy' },
];

export interface SpecialActionOption {
  id: string;
  label: string;
  href: string;
  description: string;
}

export const SPECIAL_LINK_ACTIONS: SpecialActionOption[] = [
  { id: 'action_amirbot', label: 'Open AmirBot Drawer', href: 'action:amirbot', description: 'Opens the AI assistant chat drawer' },
  { id: 'action_cart', label: 'Open Cart Drawer', href: 'action:cart', description: 'Opens the slide-out cart drawer' },
];

export interface LayoutContentSection {
  id: string;
  title: string;
  body: string;
  visible: boolean;
}

export interface HeaderNavItem {
  id: string;
  label: string;
  href: string;
  visible: boolean;
  showOnMobile: boolean;
}

export interface HeaderCustomButtonConfig {
  visible: boolean;
  label: string;
  href: string;
}

export interface FooterLinkItem {
  id: string;
  label: string;
  href: string;
  visible: boolean;
}

export interface FooterMenuColumn {
  id: string;
  title: string;
  visible: boolean;
  links: FooterLinkItem[];
}

export interface FooterSocialItem {
  id: string;
  platform: SocialPlatform;
  label: string;
  url: string;
  visible: boolean;
}

export interface FooterContactItem {
  id: string;
  type: ContactItemType;
  label: string;
  href: string;
  visible: boolean;
}

export interface SiteLayoutConfig {
  header: {
    logoVisible: boolean;
    logoImageUrl: string;
    logoImageAlt: string;
    logoTitle: string;
    logoSubtitle: string;
    logoHref: string;
    navItems: HeaderNavItem[];
    searchVisible: boolean;
    themeToggleVisible: boolean;
    botButtonVisible: boolean;
    botButtonLabel: string;
    cartButtonVisible: boolean;
    cartButtonLabel: string;
    cartButtonHref: string;
    customButton: HeaderCustomButtonConfig;
  };
  footer: {
    visible: boolean;
    sectionOrder: FooterSectionId[];
    brand: {
      visible: boolean;
      showLogo: boolean;
      logoImageUrl: string;
      logoImageAlt: string;
      logoTitle: string;
      logoSubtitle: string;
      logoHref: string;
      description: string;
    };
    menusSectionVisible: boolean;
    menuColumns: FooterMenuColumn[];
    socialSectionVisible: boolean;
    socialTitle: string;
    socialLinks: FooterSocialItem[];
    contactSectionVisible: boolean;
    contactTitle: string;
    contactItems: FooterContactItem[];
    bottomBarVisible: boolean;
    copyrightText: string;
    autoCurrentYear: boolean;
    legalLinks: FooterLinkItem[];
  };
  home: {
    heroEyebrow: string;
    heroHeading: string;
    heroSubheading: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
    secondaryCtaLabel: string;
    secondaryCtaHref: string;
    locationBadgeText: string;
    etaBadgeText: string;
    heroImageUrl: string;
    heroImageAlt: string;
    categoriesEyebrow: string;
    categoriesHeading: string;
    categoriesVisible: boolean;
    highlightsEyebrow: string;
    highlightsHeading: string;
    highlightsVisible: boolean;
    ctaHeading: string;
    ctaSubheading: string;
    ctaButtonLabel: string;
    ctaButtonHref: string;
    ctaVisible: boolean;
    heroVisible: boolean;
    sectionOrder: HomeSectionId[];
    seoTitle: string;
    seoDescription: string;
  };
  menu: {
    heading: string;
    subheading: string;
    showSubheading: boolean;
    showHoursBadge: boolean;
    emptySearchTitle: string;
    emptySearchSubtitle: string;
    seoTitle: string;
    seoDescription: string;
  };
  highlights: {
    categorySubtitles: Record<string, string>;
    fallbackSubtitle: string;
    promoBannerEnabled: boolean;
    promoBannerText: string;
    promoBannerHref: string;
  };
  locations: {
    heading: string;
    subheading: string;
    cardTitle: string;
    deliverySubtitle: string;
    addressLabel: string;
    addressText: string;
    hoursLabel: string;
    hoursText: string;
    phoneLabel: string;
    phoneText: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
    directionsLabel: string;
    mapDestinationUrl: string;
    showDirectionsButton: boolean;
    mapOverlayButtonLabel: string;
    showMapOverlayButton: boolean;
    showMap: boolean;
    seoTitle: string;
    seoDescription: string;
  };
  cart: {
    cartHeading: string;
    cartDescription: string;
    cartButtonLabel: string;
    chatHeading: string;
    chatSubheading: string;
    chatButtonLabel: string;
  };
  terms: {
    title: string;
    lastUpdated: string;
    seoTitle: string;
    seoDescription: string;
    sections: LayoutContentSection[];
  };
  privacy: {
    title: string;
    lastUpdated: string;
    seoTitle: string;
    seoDescription: string;
    sections: LayoutContentSection[];
  };
  site: {
    websiteName: string;
    websiteSubtitle: string;
    defaultLogoUrl: string;
    defaultLogoAlt: string;
    brandTagline: string;
    footerLinksTitle: string;
    footerSocialTitle: string;
    footerContactTitle: string;
    facebookUrl: string;
    copyrightText: string;
  };
}

export type LayoutPageKey = keyof SiteLayoutConfig;

export const DEFAULT_HOME_SECTION_ORDER: HomeSectionId[] = ['hero', 'categories', 'highlights', 'cta'];
export const DEFAULT_FOOTER_SECTION_ORDER: FooterSectionId[] = ['brand', 'menus', 'social', 'contact'];
export const DEFAULT_MAP_DESTINATION_URL = `https://www.google.com/maps/dir/?api=1&destination=${SHOP_LAT},${SHOP_LNG}`;

export const DEFAULT_SITE_LAYOUT: SiteLayoutConfig = {
  header: {
    logoVisible: true,
    logoImageUrl: '',
    logoImageAlt: 'Amir Fast Food Logo',
    logoTitle: 'Amir',
    logoSubtitle: 'Fast Food',
    logoHref: '/',
    navItems: [
      { id: 'nav_home', label: 'Home', href: '/', visible: true, showOnMobile: true },
      { id: 'nav_menu', label: 'Menu', href: '/menu', visible: true, showOnMobile: true },
      { id: 'nav_locations', label: 'Locations', href: '/locations', visible: true, showOnMobile: false },
    ],
    searchVisible: true,
    themeToggleVisible: true,
    botButtonVisible: true,
    botButtonLabel: 'Toggle AmirBot',
    cartButtonVisible: true,
    cartButtonLabel: 'Cart',
    cartButtonHref: 'action:cart',
    customButton: {
      visible: false,
      label: 'Order Now',
      href: '/menu',
    },
  },
  footer: {
    visible: true,
    sectionOrder: ['brand', 'menus', 'social', 'contact'],
    brand: {
      visible: true,
      showLogo: true,
      logoImageUrl: '',
      logoImageAlt: 'Amir Fast Food Logo',
      logoTitle: 'Amir',
      logoSubtitle: 'Fast Food',
      logoHref: '/',
      description: 'Shawarma, smash burgers, and combo deals in Lahore.',
    },
    menusSectionVisible: true,
    menuColumns: [
      {
        id: 'col_links',
        title: 'Links',
        visible: true,
        links: [
          { id: 'fl_menu', label: 'Menu', href: '/menu', visible: true },
          { id: 'fl_locations', label: 'Locations', href: '/locations', visible: true },
          { id: 'fl_amirbot', label: 'Ask AmirBot (AI Assistant)', href: 'action:amirbot', visible: true },
        ],
      },
    ],
    socialSectionVisible: true,
    socialTitle: 'Social',
    socialLinks: [
      {
        id: 'soc_facebook',
        platform: 'facebook',
        label: 'Amir Fast Food on Facebook',
        url: 'https://www.facebook.com/Amirfastfoodofficial/',
        visible: true,
      },
      {
        id: 'soc_whatsapp',
        platform: 'whatsapp',
        label: 'Chat with Amir Fast Food on WhatsApp',
        url: `https://wa.me/${SHOP_WHATSAPP}`,
        visible: true,
      },
    ],
    contactSectionVisible: true,
    contactTitle: 'Contact',
    contactItems: [
      {
        id: 'cnt_phone',
        type: 'phone',
        label: SHOP_PHONE_DISPLAY,
        href: `tel:${SHOP_PHONE_DISPLAY.replace(/\s+/g, '')}`,
        visible: true,
      },
      {
        id: 'cnt_address',
        type: 'address',
        label: 'Amir Fast Food, Kakazai, Lahore',
        href: '/locations',
        visible: true,
      },
    ],
    bottomBarVisible: true,
    copyrightText: '© 2026 Amir Fast Food. All rights reserved.',
    autoCurrentYear: false,
    legalLinks: [
      { id: 'leg_terms', label: 'Terms of Use', href: '/terms', visible: true },
      { id: 'leg_privacy', label: 'Privacy Policy', href: '/privacy', visible: true },
    ],
  },
  home: {
    heroEyebrow: 'Amir Fast Food',
    heroHeading: 'The flavor that finds you',
    heroSubheading: 'Shawarma, burgers and combos from Kakazai, Lahore — order online for delivery.',
    primaryCtaLabel: 'Order Now',
    primaryCtaHref: '/menu',
    secondaryCtaLabel: 'View Menu',
    secondaryCtaHref: '/menu',
    locationBadgeText: 'Kakazai, Lahore',
    etaBadgeText: 'Estimated 30–40 mins',
    heroImageUrl: '/hero.webp',
    heroImageAlt: 'Amir Fast Food - Shawarma & Burgers',
    categoriesEyebrow: 'Explore',
    categoriesHeading: 'Our Categories',
    categoriesVisible: true,
    highlightsEyebrow: 'Favorites',
    highlightsHeading: 'Our highlights',
    highlightsVisible: true,
    ctaHeading: 'Hungry?',
    ctaSubheading: 'Order online in a few taps.',
    ctaButtonLabel: 'Order Now',
    ctaButtonHref: '/menu',
    ctaVisible: true,
    heroVisible: true,
    sectionOrder: ['hero', 'categories', 'highlights', 'cta'],
    seoTitle: 'Amir Fast Food - Shawarma, Burgers & Combos',
    seoDescription: 'Order Shawarma and Burgers online in Lahore from Amir Fast Food.',
  },
  menu: {
    heading: 'Our Menu',
    subheading: 'Crispy Broast, Gourmet Smash Burgers & Loaded Deals.',
    showSubheading: true,
    showHoursBadge: true,
    emptySearchTitle: 'No items found matching your search',
    emptySearchSubtitle: 'Try another item name or view the full menu.',
    seoTitle: 'Menu - Amir Fast Food',
    seoDescription: 'Explore the full Amir Fast Food menu: authentic shawarma, handcrafted smash burgers, crispy chicken, and combo deals in Lahore.',
  },
  highlights: {
    categorySubtitles: {
      cat_deals: 'Value Packs',
      cat_specials: 'Chef Recommended',
      cat_burgers: 'Smash & Zinger',
      cat_shawarma: 'Authentic Arab',
      cat_pizza: 'Oven Baked',
      cat_chicken: 'Crispy Fried',
      cat_sandwiches_fries: 'Loaded Snacks',
      cat_drinks: 'Cold Beverages',
    },
    fallbackSubtitle: 'Explore Menu',
    promoBannerEnabled: false,
    promoBannerText: '',
    promoBannerHref: '/menu',
  },
  locations: {
    heading: 'Our Location',
    subheading: 'Amir Fast Food, Kakazai, Lahore',
    cardTitle: 'Amir Fast Food',
    deliverySubtitle: 'Delivery in Lahore (see delivery area and fees in the Terms)',
    addressLabel: 'Address',
    addressText: SHOP_ADDRESS,
    hoursLabel: 'Operational Hours',
    hoursText: SHOP_HOURS_DISPLAY,
    phoneLabel: 'Contact Phone',
    phoneText: SHOP_PHONE_DISPLAY,
    primaryCtaLabel: 'Order Now',
    primaryCtaHref: '/menu',
    directionsLabel: 'Get Directions',
    mapDestinationUrl: DEFAULT_MAP_DESTINATION_URL,
    showDirectionsButton: true,
    mapOverlayButtonLabel: 'Open in Google Maps',
    showMapOverlayButton: true,
    showMap: true,
    seoTitle: 'Our Location - Amir Fast Food',
    seoDescription: 'Visit or order from Amir Fast Food in Kakazai, Lahore.',
  },
  cart: {
    cartHeading: 'Your Cart',
    cartDescription: 'Review your items and proceed to checkout when ready.',
    cartButtonLabel: 'View Cart',
    chatHeading: 'Ask AmirBot',
    chatSubheading: 'I can help you build your cart, take your delivery and payment details, and place your order.',
    chatButtonLabel: 'Open Chat',
  },
  terms: {
    title: 'Terms of Service',
    lastUpdated: 'Last updated: October 2026',
    seoTitle: 'Terms of Service - Amir Fast Food',
    seoDescription: 'Terms of Service and ordering policies for Amir Fast Food in Lahore.',
    sections: [
      {
        id: 'terms_hours',
        title: '1. Operational Hours & Service Area',
        body: 'Hours: Every day, 6:00 PM – 2:00 AM (Pakistan Standard Time). Orders are accepted during opening hours only.\nService Area: Online delivery orders are accepted within a maximum radius of 15 km from our location at Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, 54000. Orders outside this distance cannot be fulfilled.',
        visible: true,
      },
      {
        id: 'terms_pricing',
        title: '2. Pricing & Menu Items',
        body: 'All prices are listed in Pakistani Rupees (PKR) and include applicable sales taxes. Menu item availability and prices are subject to change without prior notice. The total calculated at checkout is authoritative and final.',
        visible: true,
      },
      {
        id: 'terms_delivery_payment',
        title: '3. Delivery Fees & Payment Methods',
        body: 'Accepted Payment Methods: Cash on Delivery (COD), EasyPaisa, and JazzCash manual transfer.\nOnline-transfer orders start preparation after we verify the Transaction ID in our EasyPaisa/JazzCash app. Each Transaction ID can be used for one order only.\n• Free Delivery Area: Delivery is free within a 5 km radius from our restaurant.\n• Distance Fee: Deliveries beyond 5 km incur an additional PKR 100 per extra kilometer up to 15 km.\n• Cash on Delivery (COD) Fee: A PKR 100 fee applies to COD orders when the subtotal is under PKR 1000. COD fee is waived for orders of PKR 1000 or more, and for all online transfers.',
        visible: true,
      },
      {
        id: 'terms_eta',
        title: '4. Estimated Delivery Time',
        body: 'Estimated delivery 30–40 minutes, depending on distance and order volume. Delivery times are estimates and may vary depending on weather, traffic, and order volume.',
        visible: true,
      },
      {
        id: 'terms_tracking',
        title: '5. Order Tracking & Push Notifications',
        body: 'Upon completing checkout, you will receive an order confirmation and permanent link to track your order status live. You may optionally enable browser push notifications to receive real-time updates as your food moves through preparation and delivery.',
        visible: true,
      },
      {
        id: 'terms_cancel',
        title: '6. Cancellation & Refund Policy',
        body: 'You can cancel an order online on the tracking page only while its status is "Order Received" (before kitchen preparation begins). Once preparation starts, online cancellation closes — please call 0301 4265785 for assistance.\nThe restaurant reserves the right to cancel an order if items become unavailable, or if the address is unreachable or outside our delivery area. In such cases, the cancellation reason will appear in the order tracker, and online payments will be refunded promptly.',
        visible: true,
      },
      {
        id: 'terms_missing',
        title: '7. Missing or Incorrect Items',
        body: 'If any item in your delivered order is missing or incorrect, please contact us immediately on 0301 4265785. We review each situation and arrange an appropriate replacement or correction.',
        visible: true,
      },
      {
        id: 'terms_bot',
        title: '8. Automated Assistant (AmirBot)',
        body: 'AmirBot can help you build the cart and fill your details, but an order is placed only when you press "Confirm & place order". Its answers may be wrong and checkout totals are authoritative.',
        visible: true,
      },
      {
        id: 'terms_general',
        title: '9. General Terms & Updates',
        body: 'We may update these terms periodically to reflect service or operational adjustments. Continued use of the website following changes constitutes acceptance of the updated terms.',
        visible: true,
      },
      {
        id: 'terms_contact',
        title: '10. Contact Us',
        body: 'For inquiries, support, or feedback, contact Amir Fast Food at +92 301 4265785 or visit our location at Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, 54000.',
        visible: true,
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    lastUpdated: 'Last updated: October 2026',
    seoTitle: 'Privacy Policy - Amir Fast Food',
    seoDescription: 'Privacy Policy for Amir Fast Food: how customer order data is handled.',
    sections: [
      {
        id: 'priv_collect',
        title: '1. Information We Collect',
        body: 'We collect only the information necessary to prepare and deliver your orders:\n• Contact Information: Your name, phone number, delivery address, and optional email address.\n• Order Details: Items and options selected, order notes, payment method (Cash on Delivery or manual online transfer), Transaction ID (for manual transfers), order timestamp, and status history.\n• Device Coordinates: Approximate latitude and longitude only if you explicitly choose to tap "Use my current location" to assist with address entry and delivery distance calculation.\n• Delivery Dispatch: Rider name and phone number assigned by restaurant staff to your delivery.',
        visible: true,
      },
      {
        id: 'priv_use',
        title: '2. How We Use Your Information',
        body: 'Your information is used solely to prepare food orders in our kitchen, calculate delivery distance, dispatch orders to your address, provide live tracking updates, and communicate with you about your order if needed.',
        visible: true,
      },
      {
        id: 'priv_payment',
        title: '3. Payment Information',
        body: 'We do not operate an automated credit card payment gateway and do not collect or store credit card numbers. Payment is made via Cash on Delivery (COD) or manual transfer through EasyPaisa / JazzCash, where you submit a Transaction ID (TID) to confirm payment.',
        visible: true,
      },
      {
        id: 'priv_providers',
        title: '4. Service Providers & Third Parties',
        body: 'We never sell, rent, or trade your personal information. We utilize trusted infrastructure providers to operate the service:\n• Supabase: Encrypted cloud database for storing order records and push subscription endpoints.\n• Vercel: Cloud application hosting and Node.js serverless functions.\n• Google Gemini: Server-side conversational AI for AmirBot menu Q&A and cart assistance.\n• OpenStreetMap: Nominatim API for geocoding and map tile embed on our Locations page.\n• Gmail SMTP: Dispatches receipt emails when an email address is provided.\n• Web Push Service: Browser push services for delivering order status notifications when permission is granted.',
        visible: true,
      },
      {
        id: 'priv_storage',
        title: '5. Browser Storage & Cookies',
        body: 'We do not use advertising or tracking cookies. We utilize standard client-side storage for functionality:\n• localStorage: Stores your active shopping cart, theme preference (light/dark), and recent order IDs for tracking.\n• sessionStorage: Stores conversation messages with AmirBot for the duration of your session.\n• Service Worker Cache: Caches application assets for offline capability and fast loading.',
        visible: true,
      },
      {
        id: 'priv_retention',
        title: '6. Data Retention & Your Rights',
        body: 'We keep order records only as long as necessary to fulfill orders, operate the restaurant, and satisfy accounting obligations. You may contact us at any time to verify, update, or request deletion of your information.',
        visible: true,
      },
      {
        id: 'priv_security',
        title: '7. Security',
        body: 'All communication between your browser and our servers is encrypted using HTTPS. Admin staff access is protected by a password-style PIN and an authenticated session.',
        visible: true,
      },
      {
        id: 'priv_contact',
        title: '8. Contact Us',
        body: 'For questions regarding your privacy, contact Amir Fast Food at +92 301 4265785 or visit our branch at Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, 54000.',
        visible: true,
      },
    ],
  },
  site: {
    websiteName: 'Amir Fast Food',
    websiteSubtitle: 'Shawarma, Smash Burgers & Deals',
    defaultLogoUrl: '',
    defaultLogoAlt: 'Amir Fast Food Logo',
    brandTagline: 'Shawarma, smash burgers, and combo deals in Lahore.',
    footerLinksTitle: 'Links',
    footerSocialTitle: 'Social',
    footerContactTitle: 'Contact',
    facebookUrl: 'https://www.facebook.com/Amirfastfoodofficial/',
    copyrightText: '© 2026 Amir Fast Food. All rights reserved.',
  },
};

function sanitizeStr(raw: unknown, fallback: string, maxLen = 500): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw.replace(/<[^>]*>/g, '').trim();
  return clean ? clean.slice(0, maxLen) : fallback;
}

function sanitizeOptionalStr(raw: unknown, fallback: string, maxLen = 500): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/<[^>]*>/g, '').trim().slice(0, maxLen);
}

const KNOWN_INTERNAL_PATHS = new Set(PUBLIC_PAGE_REGISTRY.map(p => p.path));

export function isValidInternalPublicPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('..')) return false;
  const basePath = trimmed.split(/[?#]/)[0] || '/';
  return KNOWN_INTERNAL_PATHS.has(basePath);
}

/**
 * Validates and sanitizes navigation/button/contact link destinations.
 * Allows registered public internal routes, special interactive actions (`action:amirbot`, `action:cart`),
 * safe external `https:` / `http:` URLs, `tel:`, and `mailto:` (when allowContactSchemes=true).
 */
export function sanitizeLinkHref(
  raw: unknown,
  fallback: string,
  options: { allowActions?: boolean; allowHttp?: boolean; allowContactSchemes?: boolean } = {}
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  const { allowActions = false, allowHttp = true, allowContactSchemes = false } = options;

  if (allowActions && (trimmed === 'action:amirbot' || trimmed === 'action:cart')) {
    return trimmed;
  }

  if (trimmed.startsWith('/')) {
    return isValidInternalPublicPath(trimmed) ? trimmed.slice(0, 200) : fallback;
  }

  if (allowContactSchemes) {
    if (/^tel:[+\d\s()-]{4,30}$/i.test(trimmed)) {
      return `tel:${trimmed.slice(4).replace(/[^\d+]/g, '').slice(0, 24)}`;
    }
    if (/^mailto:[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/i.test(trimmed)) {
      return trimmed.slice(0, 160);
    }
  }

  try {
    const parsed = new URL(trimmed);
    const protoOk = parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:');
    if (protoOk && !parsed.username && !parsed.password) {
      return parsed.toString().slice(0, 400);
    }
  } catch {}

  return fallback;
}

/**
 * Validates destination map URLs specifically (https/http only, rejects unsafe schemes or local/private hosts).
 */
export function sanitizeMapUrl(raw: unknown, fallback = DEFAULT_MAP_DESTINATION_URL): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username &&
      !parsed.password &&
      host &&
      host !== 'localhost' &&
      !host.endsWith('.local') &&
      !host.endsWith('.internal')
    ) {
      return parsed.toString().slice(0, 500);
    }
  } catch {}
  return fallback;
}

export function sanitizeMediaPath(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return trimmed.slice(0, 300);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.toString().slice(0, 400);
    }
  } catch {}
  return fallback;
}

/**
 * Strictly validates an admin-entered destination URL (returns an error string if unsafe or invalid).
 */
export function validateAdminDestinationInput(
  raw: string,
  options: { allowEmpty?: boolean; allowActions?: boolean; allowContactSchemes?: boolean; externalOnly?: boolean } = {}
): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return options.allowEmpty ? null : 'Link destination cannot be empty.';
  }

  if (options.allowActions && (trimmed === 'action:amirbot' || trimmed === 'action:cart')) {
    return null;
  }

  if (trimmed.startsWith('/')) {
    if (options.externalOnly) {
      return 'Please enter a full external URL starting with https:// or http://.';
    }
    if (!isValidInternalPublicPath(trimmed)) {
      return 'Internal destination must point to an existing public website page.';
    }
    return null;
  }

  if (options.allowContactSchemes) {
    if (trimmed.toLowerCase().startsWith('tel:')) {
      const digits = trimmed.slice(4).replace(/[^\d+]/g, '');
      return digits.length >= 5 ? null : 'Please enter a valid phone number after tel:.';
    }
    if (trimmed.toLowerCase().startsWith('mailto:')) {
      const email = trimmed.slice(7).trim();
      return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? null : 'Please enter a valid email address after mailto:.';
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return `Unsupported URL scheme "${parsed.protocol}". Only https:// or http:// links are permitted.`;
    }
    if (parsed.username || parsed.password) {
      return 'URLs cannot contain embedded credentials.';
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return 'Local or private network URLs are not permitted.';
    }
    return null;
  } catch {
    return 'Please enter a valid URL (for example https://maps.google.com/...) or select a public page.';
  }
}

export function formatCopyrightText(template: string, autoCurrentYear: boolean): string {
  const base = sanitizeStr(template, DEFAULT_SITE_LAYOUT.footer.copyrightText, 160);
  if (!autoCurrentYear) return base;
  const yearStr = String(new Date().getFullYear());
  if (base.includes('{year}')) {
    return base.replace(/\{year\}/g, yearStr);
  }
  return base.replace(/\b20\d{2}\b/, yearStr);
}

function mergeContentSections(raw: unknown, defaults: LayoutContentSection[]): LayoutContentSection[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return defaults.map(s => ({ ...s }));
  }
  const clean: LayoutContentSection[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 30; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const rawId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 60) : `section_${i + 1}`;
    if (seen.has(rawId)) continue;
    seen.add(rawId);
    const title = sanitizeStr(entry.title, '', 140);
    const body = sanitizeOptionalStr(entry.body, '', 4000);
    if (!title && !body) continue;
    clean.push({
      id: rawId,
      title: title || 'Section',
      body,
      visible: entry.visible !== false,
    });
  }
  return clean.length > 0 ? clean : defaults.map(s => ({ ...s }));
}

function mergeHeaderNavItems(raw: unknown, defaults: HeaderNavItem[]): HeaderNavItem[] {
  if (!Array.isArray(raw)) {
    return defaults.map(n => ({ ...n }));
  }
  const clean: HeaderNavItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 12; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 50) : `nav_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = sanitizeStr(entry.label, '', 40);
    if (!label) continue;
    const href = sanitizeLinkHref(entry.href, '/', { allowActions: true, allowHttp: true });
    clean.push({
      id,
      label,
      href,
      visible: entry.visible !== false,
      showOnMobile: entry.showOnMobile !== false,
    });
  }
  return clean.length > 0 ? clean : defaults.map(n => ({ ...n }));
}

function mergeFooterLinks(raw: unknown, defaults: FooterLinkItem[], allowEmpty = false): FooterLinkItem[] {
  if (!Array.isArray(raw)) {
    return defaults.map(l => ({ ...l }));
  }
  const clean: FooterLinkItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 15; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 50) : `flink_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = sanitizeStr(entry.label, '', 80);
    if (!label) continue;
    const href = sanitizeLinkHref(entry.href, '/menu', { allowActions: true, allowHttp: true, allowContactSchemes: true });
    clean.push({
      id,
      label,
      href,
      visible: entry.visible !== false,
    });
  }
  if (clean.length === 0 && !allowEmpty) {
    return defaults.map(l => ({ ...l }));
  }
  return clean;
}

function mergeFooterColumns(
  raw: unknown,
  legacyLinksTitle: string,
  defaults: FooterMenuColumn[]
): FooterMenuColumn[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return defaults.map((col, idx) => ({
      ...col,
      title: idx === 0 && legacyLinksTitle ? legacyLinksTitle : col.title,
      links: col.links.map(l => ({ ...l })),
    }));
  }
  const clean: FooterMenuColumn[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 4; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 50) : `fcol_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const title = sanitizeStr(entry.title, 'Menu', 40);
    clean.push({
      id,
      title,
      visible: entry.visible !== false,
      links: mergeFooterLinks(entry.links, defaults[0]?.links || [], true),
    });
  }
  return clean.length > 0 ? clean : defaults.map(c => ({ ...c, links: c.links.map(l => ({ ...l })) }));
}

const VALID_PLATFORMS = new Set<SocialPlatform>(['facebook', 'whatsapp', 'instagram', 'tiktok', 'youtube', 'x', 'website']);

function mergeSocialLinks(
  raw: unknown,
  legacyFacebookUrl: string,
  defaults: FooterSocialItem[]
): FooterSocialItem[] {
  if (!Array.isArray(raw)) {
    return defaults.map(item =>
      item.platform === 'facebook' && legacyFacebookUrl
        ? { ...item, url: sanitizeLinkHref(legacyFacebookUrl, item.url) }
        : { ...item }
    );
  }
  const clean: FooterSocialItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 10; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 50) : `soc_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const platform: SocialPlatform = VALID_PLATFORMS.has(entry.platform) ? entry.platform : 'website';
    const url = sanitizeLinkHref(entry.url, '', { allowHttp: true });
    if (!url) continue;
    const label = sanitizeStr(entry.label, `Amir Fast Food (${platform})`, 80);
    clean.push({
      id,
      platform,
      label,
      url,
      visible: entry.visible !== false,
    });
  }
  return clean;
}

const VALID_CONTACT_TYPES = new Set<ContactItemType>(['phone', 'email', 'address', 'hours', 'custom']);

function mergeContactItems(raw: unknown, defaults: FooterContactItem[]): FooterContactItem[] {
  if (!Array.isArray(raw)) {
    return defaults.map(c => ({ ...c }));
  }
  const clean: FooterContactItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && clean.length < 8; i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 50) : `cnt_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const type: ContactItemType = VALID_CONTACT_TYPES.has(entry.type) ? entry.type : 'custom';
    const label = sanitizeStr(entry.label, '', 140);
    if (!label) continue;
    let rawHref = typeof entry.href === 'string' ? entry.href.trim() : '';
    if (!rawHref && type === 'phone') {
      const digits = label.replace(/[^\d+]/g, '');
      if (digits.length >= 5) rawHref = `tel:${digits}`;
    } else if (!rawHref && type === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(label)) {
      rawHref = `mailto:${label}`;
    }
    const href = rawHref
      ? sanitizeLinkHref(rawHref, '', { allowActions: true, allowHttp: true, allowContactSchemes: true })
      : '';
    clean.push({
      id,
      type,
      label,
      href,
      visible: entry.visible !== false,
    });
  }
  return clean;
}

export function mergeWithLayoutDefaults(raw: unknown): SiteLayoutConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const d = DEFAULT_SITE_LAYOUT;

  const s = (src.site && typeof src.site === 'object' ? src.site : {}) as Record<string, any>;
  const legacySite = {
    websiteName: sanitizeStr(s.websiteName, d.site.websiteName, 60),
    websiteSubtitle: sanitizeStr(s.websiteSubtitle, d.site.websiteSubtitle, 100),
    defaultLogoUrl: s.defaultLogoUrl ? sanitizeMediaPath(s.defaultLogoUrl, '') : '',
    defaultLogoAlt: sanitizeStr(s.defaultLogoAlt, d.site.defaultLogoAlt, 100),
    brandTagline: sanitizeStr(s.brandTagline, d.site.brandTagline, 180),
    footerLinksTitle: sanitizeStr(s.footerLinksTitle, d.site.footerLinksTitle, 40),
    footerSocialTitle: sanitizeStr(s.footerSocialTitle, d.site.footerSocialTitle, 40),
    footerContactTitle: sanitizeStr(s.footerContactTitle, d.site.footerContactTitle, 40),
    facebookUrl: sanitizeLinkHref(s.facebookUrl, d.site.facebookUrl),
    copyrightText: sanitizeStr(s.copyrightText, d.site.copyrightText, 120),
  };

  const hdr = (src.header && typeof src.header === 'object' ? src.header : {}) as Record<string, any>;
  const customBtnRaw = (hdr.customButton && typeof hdr.customButton === 'object' ? hdr.customButton : {}) as Record<string, any>;

  const ftr = (src.footer && typeof src.footer === 'object' ? src.footer : {}) as Record<string, any>;
  const fBrand = (ftr.brand && typeof ftr.brand === 'object' ? ftr.brand : {}) as Record<string, any>;
  const rawFooterOrder = Array.isArray(ftr.sectionOrder) ? ftr.sectionOrder : d.footer.sectionOrder;
  const validFooterOrderSet = new Set<FooterSectionId>(DEFAULT_FOOTER_SECTION_ORDER);
  const cleanFooterOrder: FooterSectionId[] = [];
  for (const sec of rawFooterOrder) {
    if (validFooterOrderSet.has(sec) && !cleanFooterOrder.includes(sec)) cleanFooterOrder.push(sec);
  }
  for (const req of DEFAULT_FOOTER_SECTION_ORDER) {
    if (!cleanFooterOrder.includes(req)) cleanFooterOrder.push(req);
  }

  const h = (src.home && typeof src.home === 'object' ? src.home : {}) as Record<string, any>;
  const rawOrder = Array.isArray(h.sectionOrder) ? h.sectionOrder : d.home.sectionOrder;
  const validOrderSet = new Set<HomeSectionId>(DEFAULT_HOME_SECTION_ORDER);
  const cleanOrder: HomeSectionId[] = [];
  for (const sec of rawOrder) {
    if (validOrderSet.has(sec) && !cleanOrder.includes(sec)) cleanOrder.push(sec);
  }
  for (const req of DEFAULT_HOME_SECTION_ORDER) {
    if (!cleanOrder.includes(req)) cleanOrder.push(req);
  }

  const m = (src.menu && typeof src.menu === 'object' ? src.menu : {}) as Record<string, any>;
  const hl = (src.highlights && typeof src.highlights === 'object' ? src.highlights : {}) as Record<string, any>;
  const cleanSubtitles: Record<string, string> = { ...d.highlights.categorySubtitles };
  if (hl.categorySubtitles && typeof hl.categorySubtitles === 'object') {
    for (const [k, v] of Object.entries(hl.categorySubtitles)) {
      if (typeof k === 'string' && k.trim()) {
        cleanSubtitles[k.trim().slice(0, 60)] = sanitizeStr(v, d.highlights.fallbackSubtitle, 80);
      }
    }
  }

  const loc = (src.locations && typeof src.locations === 'object' ? src.locations : {}) as Record<string, any>;
  const c = (src.cart && typeof src.cart === 'object' ? src.cart : {}) as Record<string, any>;
  const t = (src.terms && typeof src.terms === 'object' ? src.terms : {}) as Record<string, any>;
  const p = (src.privacy && typeof src.privacy === 'object' ? src.privacy : {}) as Record<string, any>;

  const mergedFooterDesc = sanitizeStr(
    fBrand.description,
    s.brandTagline ? legacySite.brandTagline : d.footer.brand.description,
    220
  );
  const mergedCopyright = sanitizeStr(
    ftr.copyrightText,
    s.copyrightText ? legacySite.copyrightText : d.footer.copyrightText,
    160
  );

  return {
    header: {
      logoVisible: hdr.logoVisible !== false,
      logoImageUrl: hdr.logoImageUrl ? sanitizeMediaPath(hdr.logoImageUrl, '') : legacySite.defaultLogoUrl,
      logoImageAlt: sanitizeStr(hdr.logoImageAlt, legacySite.defaultLogoAlt, 100),
      logoTitle: sanitizeStr(hdr.logoTitle, d.header.logoTitle, 40),
      logoSubtitle: sanitizeOptionalStr(hdr.logoSubtitle, d.header.logoSubtitle, 40),
      logoHref: sanitizeLinkHref(hdr.logoHref, d.header.logoHref, { allowHttp: true }),
      navItems: mergeHeaderNavItems(hdr.navItems, d.header.navItems),
      searchVisible: hdr.searchVisible !== false,
      themeToggleVisible: hdr.themeToggleVisible !== false,
      botButtonVisible: hdr.botButtonVisible !== false,
      botButtonLabel: sanitizeStr(hdr.botButtonLabel, d.header.botButtonLabel, 60),
      cartButtonVisible: hdr.cartButtonVisible !== false,
      cartButtonLabel: sanitizeStr(hdr.cartButtonLabel, d.header.cartButtonLabel, 30),
      cartButtonHref: sanitizeLinkHref(hdr.cartButtonHref, d.header.cartButtonHref, { allowActions: true, allowHttp: true }),
      customButton: {
        visible: Boolean(customBtnRaw.visible),
        label: sanitizeStr(customBtnRaw.label, d.header.customButton.label, 35),
        href: sanitizeLinkHref(customBtnRaw.href, d.header.customButton.href, { allowActions: true, allowHttp: true }),
      },
    },
    footer: {
      visible: ftr.visible !== false,
      sectionOrder: cleanFooterOrder,
      brand: {
        visible: fBrand.visible !== false,
        showLogo: fBrand.showLogo !== false,
        logoImageUrl: fBrand.logoImageUrl ? sanitizeMediaPath(fBrand.logoImageUrl, '') : legacySite.defaultLogoUrl,
        logoImageAlt: sanitizeStr(fBrand.logoImageAlt, legacySite.defaultLogoAlt, 100),
        logoTitle: sanitizeStr(fBrand.logoTitle, d.footer.brand.logoTitle, 40),
        logoSubtitle: sanitizeOptionalStr(fBrand.logoSubtitle, d.footer.brand.logoSubtitle, 40),
        logoHref: sanitizeLinkHref(fBrand.logoHref, d.footer.brand.logoHref, { allowHttp: true }),
        description: mergedFooterDesc,
      },
      menusSectionVisible: ftr.menusSectionVisible !== false,
      menuColumns: mergeFooterColumns(ftr.menuColumns, legacySite.footerLinksTitle, d.footer.menuColumns),
      socialSectionVisible: ftr.socialSectionVisible !== false,
      socialTitle: sanitizeStr(ftr.socialTitle, legacySite.footerSocialTitle, 40),
      socialLinks: mergeSocialLinks(ftr.socialLinks, legacySite.facebookUrl, d.footer.socialLinks),
      contactSectionVisible: ftr.contactSectionVisible !== false,
      contactTitle: sanitizeStr(ftr.contactTitle, legacySite.footerContactTitle, 40),
      contactItems: mergeContactItems(ftr.contactItems, d.footer.contactItems),
      bottomBarVisible: ftr.bottomBarVisible !== false,
      copyrightText: mergedCopyright,
      autoCurrentYear: Boolean(ftr.autoCurrentYear),
      legalLinks: mergeFooterLinks(ftr.legalLinks, d.footer.legalLinks, false),
    },
    home: {
      heroEyebrow: sanitizeStr(h.heroEyebrow, d.home.heroEyebrow, 60),
      heroHeading: sanitizeStr(h.heroHeading, d.home.heroHeading, 120),
      heroSubheading: sanitizeStr(h.heroSubheading, d.home.heroSubheading, 260),
      primaryCtaLabel: sanitizeStr(h.primaryCtaLabel, d.home.primaryCtaLabel, 40),
      primaryCtaHref: sanitizeLinkHref(h.primaryCtaHref, d.home.primaryCtaHref, { allowActions: true }),
      secondaryCtaLabel: sanitizeStr(h.secondaryCtaLabel, d.home.secondaryCtaLabel, 40),
      secondaryCtaHref: sanitizeLinkHref(h.secondaryCtaHref, d.home.secondaryCtaHref, { allowActions: true }),
      locationBadgeText: sanitizeStr(h.locationBadgeText, d.home.locationBadgeText, 80),
      etaBadgeText: sanitizeStr(h.etaBadgeText, d.home.etaBadgeText, 80),
      heroImageUrl: sanitizeMediaPath(h.heroImageUrl, d.home.heroImageUrl),
      heroImageAlt: sanitizeStr(h.heroImageAlt, d.home.heroImageAlt, 140),
      categoriesEyebrow: sanitizeStr(h.categoriesEyebrow, d.home.categoriesEyebrow, 40),
      categoriesHeading: sanitizeStr(h.categoriesHeading, d.home.categoriesHeading, 80),
      categoriesVisible: h.categoriesVisible !== false,
      highlightsEyebrow: sanitizeStr(h.highlightsEyebrow, d.home.highlightsEyebrow, 40),
      highlightsHeading: sanitizeStr(h.highlightsHeading, d.home.highlightsHeading, 80),
      highlightsVisible: h.highlightsVisible !== false,
      ctaHeading: sanitizeStr(h.ctaHeading, d.home.ctaHeading, 80),
      ctaSubheading: sanitizeStr(h.ctaSubheading, d.home.ctaSubheading, 200),
      ctaButtonLabel: sanitizeStr(h.ctaButtonLabel, d.home.ctaButtonLabel, 40),
      ctaButtonHref: sanitizeLinkHref(h.ctaButtonHref, d.home.ctaButtonHref, { allowActions: true }),
      ctaVisible: h.ctaVisible !== false,
      heroVisible: h.heroVisible !== false,
      sectionOrder: cleanOrder,
      seoTitle: sanitizeStr(h.seoTitle, d.home.seoTitle, 120),
      seoDescription: sanitizeStr(h.seoDescription, d.home.seoDescription, 220),
    },
    menu: {
      heading: sanitizeStr(m.heading, d.menu.heading, 80),
      subheading: sanitizeStr(m.subheading, d.menu.subheading, 200),
      showSubheading: m.showSubheading !== false,
      showHoursBadge: m.showHoursBadge !== false,
      emptySearchTitle: sanitizeStr(m.emptySearchTitle, d.menu.emptySearchTitle, 120),
      emptySearchSubtitle: sanitizeStr(m.emptySearchSubtitle, d.menu.emptySearchSubtitle, 200),
      seoTitle: sanitizeStr(m.seoTitle, d.menu.seoTitle, 120),
      seoDescription: sanitizeStr(m.seoDescription, d.menu.seoDescription, 220),
    },
    highlights: {
      categorySubtitles: cleanSubtitles,
      fallbackSubtitle: sanitizeStr(hl.fallbackSubtitle, d.highlights.fallbackSubtitle, 60),
      promoBannerEnabled: Boolean(hl.promoBannerEnabled),
      promoBannerText: sanitizeOptionalStr(hl.promoBannerText, d.highlights.promoBannerText, 180),
      promoBannerHref: sanitizeLinkHref(hl.promoBannerHref, d.highlights.promoBannerHref, { allowActions: true }),
    },
    locations: {
      heading: sanitizeStr(loc.heading, d.locations.heading, 80),
      subheading: sanitizeStr(loc.subheading, d.locations.subheading, 160),
      cardTitle: sanitizeStr(loc.cardTitle, d.locations.cardTitle, 80),
      deliverySubtitle: sanitizeStr(loc.deliverySubtitle, d.locations.deliverySubtitle, 180),
      addressLabel: sanitizeStr(loc.addressLabel, d.locations.addressLabel, 40),
      addressText: sanitizeStr(loc.addressText, d.locations.addressText, 240),
      hoursLabel: sanitizeStr(loc.hoursLabel, d.locations.hoursLabel, 40),
      hoursText: sanitizeStr(loc.hoursText, d.locations.hoursText, 120),
      phoneLabel: sanitizeStr(loc.phoneLabel, d.locations.phoneLabel, 40),
      phoneText: sanitizeStr(loc.phoneText, d.locations.phoneText, 60),
      primaryCtaLabel: sanitizeStr(loc.primaryCtaLabel, d.locations.primaryCtaLabel, 40),
      primaryCtaHref: sanitizeLinkHref(loc.primaryCtaHref, d.locations.primaryCtaHref, { allowActions: true }),
      directionsLabel: sanitizeStr(loc.directionsLabel, d.locations.directionsLabel, 40),
      mapDestinationUrl: sanitizeMapUrl(loc.mapDestinationUrl, d.locations.mapDestinationUrl),
      showDirectionsButton: loc.showDirectionsButton !== false,
      mapOverlayButtonLabel: sanitizeStr(loc.mapOverlayButtonLabel, d.locations.mapOverlayButtonLabel, 50),
      showMapOverlayButton: loc.showMapOverlayButton !== false,
      showMap: loc.showMap !== false,
      seoTitle: sanitizeStr(loc.seoTitle, d.locations.seoTitle, 120),
      seoDescription: sanitizeStr(loc.seoDescription, d.locations.seoDescription, 220),
    },
    cart: {
      cartHeading: sanitizeStr(c.cartHeading, d.cart.cartHeading, 80),
      cartDescription: sanitizeStr(c.cartDescription, d.cart.cartDescription, 200),
      cartButtonLabel: sanitizeStr(c.cartButtonLabel, d.cart.cartButtonLabel, 40),
      chatHeading: sanitizeStr(c.chatHeading, d.cart.chatHeading, 80),
      chatSubheading: sanitizeStr(c.chatSubheading, d.cart.chatSubheading, 220),
      chatButtonLabel: sanitizeStr(c.chatButtonLabel, d.cart.chatButtonLabel, 40),
    },
    terms: {
      title: sanitizeStr(t.title, d.terms.title, 80),
      lastUpdated: sanitizeStr(t.lastUpdated, d.terms.lastUpdated, 80),
      seoTitle: sanitizeStr(t.seoTitle, d.terms.seoTitle, 120),
      seoDescription: sanitizeStr(t.seoDescription, d.terms.seoDescription, 220),
      sections: mergeContentSections(t.sections, d.terms.sections),
    },
    privacy: {
      title: sanitizeStr(p.title, d.privacy.title, 80),
      lastUpdated: sanitizeStr(p.lastUpdated, d.privacy.lastUpdated, 80),
      seoTitle: sanitizeStr(p.seoTitle, d.privacy.seoTitle, 120),
      seoDescription: sanitizeStr(p.seoDescription, d.privacy.seoDescription, 220),
      sections: mergeContentSections(p.sections, d.privacy.sections).map(sec =>
        sec.id === 'priv_providers'
          ? {
              ...sec,
              body: sec.body
                .replace(
                  /•\s*Vercel:\s*Cloud application hosting[^\n]*/g,
                  '• Vercel: Cloud application hosting and Node.js serverless functions.\n• Google Gemini: Server-side conversational AI for AmirBot menu Q&A and cart assistance.'
                )
                .replace(
                  /\n?•\s*Groq:[^\n]*/gi,
                  ''
                )
                .replace(
                  /(\n?•\s*Google Gemini:[^\n]*){2,}/g,
                  '\n• Google Gemini: Server-side conversational AI for AmirBot menu Q&A and cart assistance.'
                ),
            }
          : sec
      ),
    },
    site: {
      ...legacySite,
      brandTagline: mergedFooterDesc,
      copyrightText: mergedCopyright,
    },
  };
}
