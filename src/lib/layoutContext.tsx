import React, { createContext, useContext } from 'react';
import { DEFAULT_SITE_LAYOUT, mergeWithLayoutDefaults, type SiteLayoutConfig } from './layoutContent';
import { DEFAULT_SHOP_HOURS, normalizeShopHours, type ShopOperatingHours } from './shop';

const PublishedLayoutContext = createContext<SiteLayoutConfig>(DEFAULT_SITE_LAYOUT);
const ConfiguredShopHoursContext = createContext<ShopOperatingHours>(DEFAULT_SHOP_HOURS);

export function PublishedLayoutProvider({
  value,
  shopHours,
  children,
}: {
  value?: SiteLayoutConfig | null;
  shopHours?: ShopOperatingHours | null;
  children: React.ReactNode;
}) {
  const safeLayout = React.useMemo(() => mergeWithLayoutDefaults(value || DEFAULT_SITE_LAYOUT), [value]);
  const safeHours = React.useMemo(() => normalizeShopHours(shopHours), [shopHours]);
  return (
    <ConfiguredShopHoursContext.Provider value={safeHours}>
      <PublishedLayoutContext.Provider value={safeLayout}>
        {children}
      </PublishedLayoutContext.Provider>
    </ConfiguredShopHoursContext.Provider>
  );
}

export function usePublishedLayout(): SiteLayoutConfig {
  return useContext(PublishedLayoutContext);
}

export function useConfiguredShopHours(): ShopOperatingHours {
  return useContext(ConfiguredShopHoursContext);
}
