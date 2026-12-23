import { SHOP_LAT, SHOP_LNG } from '../lib/shop';
import { createFileRoute } from '@tanstack/react-router';
import { seo } from '../lib/seo';
import { getPublishedLayoutFn } from '../lib/backendApi';
import { usePublishedLayout } from '../lib/layoutContext';
import { DEFAULT_MAP_DESTINATION_URL, DEFAULT_SITE_LAYOUT, sanitizeMapUrl } from '../lib/layoutContent';
import { StorefrontLink } from '../components/navigation/StorefrontLink';
import { useShopStatus } from '../hooks/useShopStatus';
import { MapPin, Clock, Phone, ExternalLink, ArrowRight, Navigation } from 'lucide-react';
import React, { useState, useEffect, useRef } from 'react';

export const Route = createFileRoute('/locations')({
  staleTime: 0,
  gcTime: 0,
  loader: async () => ({ layout: await getPublishedLayoutFn() }),
  head: ({ loaderData }) => {
    const loc = loaderData?.layout?.locations || DEFAULT_SITE_LAYOUT.locations;
    return seo({ title: loc.seoTitle, description: loc.seoDescription, path: '/locations' });
  },
  component: LocationsPage,
});

function LocationsPage() {
  const loc = usePublishedLayout().locations;
  const shopStatus = useShopStatus();
  const [mapMounted, setMapMounted] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !loc.showMap) return;

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            setMapMounted(true);
            observer.disconnect();
          }
        },
        { rootMargin: '300px' }
      );
      if (containerRef.current) {
        observer.observe(containerRef.current);
      }
      return () => observer.disconnect();
    } else if ('requestIdleCallback' in window) {
      const id = (window as any).requestIdleCallback(() => setMapMounted(true));
      return () => (window as any).cancelIdleCallback(id);
    } else {
      const timer = setTimeout(() => setMapMounted(true), 1000);
      return () => clearTimeout(timer);
    }
  }, [loc.showMap]);

  const directionsUrl = sanitizeMapUrl(loc.mapDestinationUrl, DEFAULT_MAP_DESTINATION_URL);

  return (
    <div className="container py-10 sm:py-16 w-full min-w-0">
      <div className="max-w-2xl mx-auto text-center mb-10 sm:mb-12 space-y-3">
        <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-primary">
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
          Visit or Order Delivery
        </span>
        <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-foreground tracking-tight">
          {loc.heading}
        </h1>
        <p className="text-muted-foreground text-base sm:text-lg">{loc.subheading}</p>
      </div>

      <div className={`grid grid-cols-1 ${loc.showMap ? 'lg:grid-cols-12' : ''} gap-8 lg:gap-10 items-stretch card-craft p-5 sm:p-8 lg:p-10 shadow-sm`}>
        <div className={`${loc.showMap ? 'lg:col-span-5' : ''} flex flex-col justify-between space-y-6`}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-foreground tracking-tight">
                {loc.cardTitle}
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                  shopStatus.open
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${shopStatus.open ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {shopStatus.open ? 'Open Now' : `Opens ${shopStatus.opensAtLabel}`}
              </span>
            </div>
            <p className="text-sm font-medium text-primary">{loc.deliverySubtitle}</p>

            <div className="space-y-3.5 pt-2">
              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-secondary/60 border border-border/70">
                <div className="h-9 w-9 rounded-xl bg-card border border-border flex items-center justify-center text-primary shrink-0">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{loc.addressLabel}</p>
                  <p className="text-sm font-medium text-foreground mt-0.5 leading-relaxed">{loc.addressText}</p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-secondary/60 border border-border/70">
                <div className="h-9 w-9 rounded-xl bg-card border border-border flex items-center justify-center text-primary shrink-0">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{loc.hoursLabel}</p>
                  <p className="text-sm font-medium text-foreground mt-0.5">{shopStatus.hoursDisplay} (PKT)</p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-secondary/60 border border-border/70">
                <div className="h-9 w-9 rounded-xl bg-card border border-border flex items-center justify-center text-primary shrink-0">
                  <Phone className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{loc.phoneLabel}</p>
                  <a
                    href={`tel:${loc.phoneText.replace(/[^\d+]/g, '')}`}
                    className="price-num text-sm font-semibold text-foreground hover:text-primary transition-colors mt-0.5 inline-block"
                  >
                    {loc.phoneText}
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row gap-3">
            <StorefrontLink
              href={loc.primaryCtaHref}
              fallback="/menu"
              className="btn-craft-primary h-12 px-7 text-sm flex-1"
            >
              <span>{loc.primaryCtaLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </StorefrontLink>
            {loc.showDirectionsButton && (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-craft-secondary h-12 px-6 text-sm flex-1"
              >
                <Navigation className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{loc.directionsLabel}</span>
              </a>
            )}
          </div>
        </div>

        {loc.showMap && (
          <div
            ref={containerRef}
            className="lg:col-span-7 h-80 sm:h-96 lg:h-auto lg:min-h-[420px] w-full rounded-2xl overflow-hidden border border-border bg-secondary flex flex-col items-center justify-center relative"
          >
            {(!mapMounted || !iframeLoaded) && (
              <div className="absolute inset-0 bg-secondary animate-pulse flex flex-col items-center justify-center p-6 text-center z-10 pointer-events-none">
                <div className="h-12 w-12 rounded-2xl bg-card border border-border flex items-center justify-center text-primary mb-3 shadow-sm">
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                </div>
                <span className="text-sm font-medium text-muted-foreground">Loading interactive map...</span>
              </div>
            )}

            {mapMounted && (
              <iframe
                src={`https://www.openstreetmap.org/export/embed.html?bbox=74.254939%2C31.496767%2C74.264939%2C31.502767&layer=mapnik&marker=${SHOP_LAT}%2C${SHOP_LNG}`}
                width="100%"
                height="100%"
                style={{ border: 0 }}
                allowFullScreen
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                title="Amir Fast Food location map"
                onLoad={() => setIframeLoaded(true)}
                className="w-full h-full"
              />
            )}

            {loc.showMapOverlayButton && (
              <div className="absolute bottom-3 right-3 z-20">
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-card/95 hover:bg-card text-foreground text-xs font-semibold py-2 px-3.5 rounded-xl shadow-md border border-border backdrop-blur-sm inline-flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  {loc.mapOverlayButtonLabel}
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
