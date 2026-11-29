import { friendlyMessage } from '../../lib/errors';
import { createFileRoute } from '@tanstack/react-router';
import { seo } from '../../lib/seo';
import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutTemplate,
  Save,
  Globe,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  PanelTop,
  PanelBottom,
  Settings,
  FileText,
  Sparkles,
  ShoppingBag,
  ShieldCheck,
  UtensilsCrossed,
  Smartphone,
} from 'lucide-react';
import { PinGate } from '../../components/admin/PinGate';
import { AdminNav } from '../../components/admin/AdminNav';
import { AdminProvider, useAdminContext } from '../../components/admin/AdminContext';
import { AdminImagePicker } from '../../components/admin/AdminImagePicker';
import { LinkDestinationPicker } from '../../components/admin/LinkDestinationPicker';
import { adminCall } from '../../lib/adminSession';
import { getAdminMenuDataFn } from '../../server/menu';
import {
  getAdminLayoutFn,
  saveLayoutDraftFn,
  publishLayoutFn,
  resetLayoutPageDefaultFn,
} from '../../server/layoutApi';
import {
  DEFAULT_MAP_DESTINATION_URL,
  DEFAULT_SITE_LAYOUT,
  mergeWithLayoutDefaults,
  validateAdminDestinationInput,
  type ContactItemType,
  type FooterContactItem,
  type FooterLinkItem,
  type FooterMenuColumn,
  type FooterSectionId,
  type FooterSocialItem,
  type HeaderNavItem,
  type HomeSectionId,
  type LayoutContentSection,
  type LayoutPageKey,
  type SiteLayoutConfig,
  type SocialPlatform,
} from '../../lib/layoutContent';
import type { Category } from '../../types';

export const Route = createFileRoute('/admin/layout')({
  head: () =>
    Object.assign(
      seo({
        title: 'Layout Manager - Amir Fast Food',
        description: 'Manage storefront global settings, header, footer, location map links, page content, and SEO metadata.',
        path: '/admin/layout',
        noindex: true,
      }),
      { links: [{ rel: 'manifest', href: '/admin.webmanifest' }] }
    ),
  component: AdminLayoutRoute,
});

function AdminLayoutRoute() {
  return (
    <PinGate>
      <AdminProvider>
        <AdminNav />
        <AdminLayoutManager />
      </AdminProvider>
    </PinGate>
  );
}

interface SidebarSectionGroup {
  groupLabel: string;
  items: Array<{
    key: LayoutPageKey;
    label: string;
    description: string;
    previewPath?: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }>;
}

const SIDEBAR_GROUPS: SidebarSectionGroup[] = [
  {
    groupLabel: 'Website Shell & Global',
    items: [
      {
        key: 'site',
        label: 'Global Website Settings',
        description: 'Brand identity, default logo & shared metadata',
        previewPath: '/',
        icon: Settings,
      },
      {
        key: 'header',
        label: 'Header Management',
        description: 'Top logo, navigation menus, mobile links & buttons',
        previewPath: '/',
        icon: PanelTop,
      },
      {
        key: 'footer',
        label: 'Footer Management',
        description: 'Footer logo, menu columns, contact, social & legal bar',
        previewPath: '/',
        icon: PanelBottom,
      },
      {
        key: 'locations',
        label: 'Location Settings',
        description: 'Branch address copy, Map Location Link, map & SEO',
        previewPath: '/locations',
        icon: MapPin,
      },
    ],
  },
  {
    groupLabel: 'Page Content & SEO',
    items: [
      {
        key: 'home',
        label: 'Home Page',
        description: 'Hero banner, CTAs, section order, visibility & SEO',
        previewPath: '/',
        icon: LayoutTemplate,
      },
      {
        key: 'menu',
        label: 'Menu Page',
        description: 'Headings, shop hours pill, empty search copy & SEO',
        previewPath: '/menu',
        icon: UtensilsCrossed,
      },
      {
        key: 'highlights',
        label: 'Highlights & Promo',
        description: 'Home category subtitles & promotional banner',
        previewPath: '/',
        icon: Sparkles,
      },
      {
        key: 'cart',
        label: 'Cart & AmirBot',
        description: 'Cart & AI assistant page headings and buttons',
        previewPath: '/cart',
        icon: ShoppingBag,
      },
      {
        key: 'terms',
        label: 'Terms of Service',
        description: 'Terms clauses, visibility, ordering & SEO',
        previewPath: '/terms',
        icon: FileText,
      },
      {
        key: 'privacy',
        label: 'Privacy Policy',
        description: 'Privacy clauses, visibility, ordering & SEO',
        previewPath: '/privacy',
        icon: ShieldCheck,
      },
    ],
  },
];

const HOME_SECTION_LABELS: Record<HomeSectionId, string> = {
  hero: 'Hero Banner',
  categories: 'Categories Grid',
  highlights: 'Signature Highlights',
  cta: 'Bottom Call-To-Action',
};

const FOOTER_SECTION_LABELS: Record<FooterSectionId, { title: string; subtitle: string; toggleKey: 'brand' | 'menus' | 'social' | 'contact' }> = {
  brand: { title: 'Brand & Logo Column', subtitle: 'Footer logo, restaurant title, and brand description', toggleKey: 'brand' },
  menus: { title: 'Footer Menu Columns', subtitle: 'Links columns such as Menu, Locations, and AmirBot', toggleKey: 'menus' },
  social: { title: 'Social Media Column', subtitle: 'Social network icons and links (Facebook, WhatsApp, etc.)', toggleKey: 'social' },
  contact: { title: 'Contact Details Column', subtitle: 'Phone (tel:), Email (mailto:), and Address/Map link', toggleKey: 'contact' },
};

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function SectionCard({
  title,
  description,
  isDark,
  actions,
  children,
}: {
  title: string;
  description?: string;
  isDark: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${
        isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3 border-slate-800/15 dark:border-slate-800">
        <div>
          <h2 className="text-base sm:text-lg font-black tracking-tight">{title}</h2>
          {description && (
            <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
              {description}
            </p>
          )}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

function AdminLayoutManager() {
  const { theme } = useAdminContext();
  const isDark = theme === 'dark';

  const [activeTab, setActiveTab] = useState<LayoutPageKey>('site');
  const [headerSubTab, setHeaderSubTab] = useState<'brand' | 'nav' | 'buttons'>('brand');
  const [footerSubTab, setFooterSubTab] = useState<'sections' | 'menus' | 'contact' | 'legal'>('sections');

  const [draft, setDraft] = useState<SiteLayoutConfig>(() => mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT));
  const [savedDraft, setSavedDraft] = useState<SiteLayoutConfig>(() => mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT));
  const [published, setPublished] = useState<SiteLayoutConfig>(() => mergeWithLayoutDefaults(DEFAULT_SITE_LAYOUT));
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);

  const hasUnsavedEdits = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedDraft),
    [draft, savedDraft]
  );

  const hasUnpublishedChanges = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(published),
    [draft, published]
  );

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 6000);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoading(true);
        const [layoutRes, menuRes] = await Promise.all([
          adminCall(getAdminLayoutFn),
          adminCall(getAdminMenuDataFn).catch(() => null),
        ]);
        if (!active) return;
        const cleanDraft = mergeWithLayoutDefaults(layoutRes.draft);
        const cleanPub = mergeWithLayoutDefaults(layoutRes.published);
        setDraft(cleanDraft);
        setSavedDraft(cleanDraft);
        setPublished(cleanPub);
        setUpdatedAt(layoutRes.updatedAt || null);
        setPublishedAt(layoutRes.publishedAt || null);
        if (menuRes?.categories) {
          setCategories(menuRes.categories);
        }
      } catch (err) {
        if (active) showToast('error', friendlyMessage(err, 'Failed to load layout configuration.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const updateSection = <K extends LayoutPageKey>(key: K, patch: Partial<SiteLayoutConfig[K]>) => {
    setDraft(prev => ({
      ...prev,
      [key]: {
        ...prev[key],
        ...patch,
      },
    }));
  };

  const handleSaveDraft = async () => {
    if (busy || imgBusy) return;
    try {
      setBusy(true);
      const res = await adminCall(saveLayoutDraftFn, { draft });
      const nextDraft = mergeWithLayoutDefaults(res.draft);
      const nextPub = mergeWithLayoutDefaults(res.published);
      setDraft(nextDraft);
      setSavedDraft(nextDraft);
      setPublished(nextPub);
      setUpdatedAt(res.updatedAt || null);
      showToast('success', 'Draft saved. Public storefront stays unchanged until you click Publish Live.');
    } catch (err) {
      showToast('error', friendlyMessage(err, 'Failed to save draft. Please verify any entered links or images.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    if (busy || imgBusy) return;
    try {
      setBusy(true);
      const res = await adminCall(publishLayoutFn, { draft });
      const nextDraft = mergeWithLayoutDefaults(res.draft);
      const nextPub = mergeWithLayoutDefaults(res.published);
      setDraft(nextDraft);
      setSavedDraft(nextDraft);
      setPublished(nextPub);
      setUpdatedAt(res.updatedAt || null);
      setPublishedAt(res.publishedAt || null);
      showToast('success', 'Published live! Visitors now see your updated content across the storefront.');
    } catch (err) {
      showToast('error', friendlyMessage(err, 'Failed to publish layout. Please check link formats and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleResetPageDefaults = async () => {
    if (busy || imgBusy) return;
    const activeInfo = SIDEBAR_GROUPS.flatMap(g => g.items).find(i => i.key === activeTab);
    if (!window.confirm(`Restore default settings for "${activeInfo?.label || activeTab}" in draft? You can review before publishing.`)) {
      return;
    }
    try {
      setBusy(true);
      const res = await adminCall(resetLayoutPageDefaultFn, { pageKey: activeTab, publishImmediately: false });
      const nextDraft = mergeWithLayoutDefaults(res.draft);
      setDraft(nextDraft);
      setSavedDraft(nextDraft);
      showToast('success', `${activeInfo?.label || activeTab} draft restored to defaults.`);
    } catch (err) {
      showToast('error', friendlyMessage(err, 'Failed to restore defaults.'));
    } finally {
      setBusy(false);
    }
  };

  const moveHomeSection = (index: number, dir: -1 | 1) => {
    const order = [...draft.home.sectionOrder];
    const target = index + dir;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    updateSection('home', { sectionOrder: order });
  };

  const applyGlobalLogoEverywhere = () => {
    setDraft(prev => ({
      ...prev,
      header: {
        ...prev.header,
        logoImageUrl: prev.site.defaultLogoUrl,
        logoImageAlt: prev.site.defaultLogoAlt,
      },
      footer: {
        ...prev.footer,
        brand: {
          ...prev.footer.brand,
          logoImageUrl: prev.site.defaultLogoUrl,
          logoImageAlt: prev.site.defaultLogoAlt,
        },
      },
    }));
    showToast('success', 'Applied Global Logo & Alt Text to both Header and Footer in draft.');
  };

  const surfaceCls = isDark
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const inputCls = isDark
    ? 'w-full px-3.5 py-2.5 rounded-xl border border-slate-700 bg-slate-950 text-white text-sm focus:outline-none focus:border-primary'
    : 'w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:border-primary';
  const subCardCls = isDark
    ? 'rounded-xl border border-slate-800 bg-slate-950 p-3.5 sm:p-4 space-y-3'
    : 'rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:p-4 space-y-3';
  const labelCls = `block text-xs font-bold uppercase tracking-wider mb-1 ${
    isDark ? 'text-slate-400' : 'text-slate-600'
  }`;

  const activeMeta = SIDEBAR_GROUPS.flatMap(g => g.items).find(t => t.key === activeTab);
  const mapUrlError = validateAdminDestinationInput(draft.locations.mapDestinationUrl, { externalOnly: true });

  return (
    <div className={`min-h-screen pb-16 ${isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        {/* Top Action Bar */}
        <div className={`rounded-2xl border p-4 sm:p-5 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${surfaceCls}`}>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <LayoutTemplate className="text-primary shrink-0" size={22} />
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">Layout & Dynamic Content</h1>
            </div>
            <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
              Structured management for global branding, header navigation, full footer columns, location map links, and page SEO.
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-2.5 text-[11px] font-bold">
              {hasUnsavedEdits ? (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500 border border-amber-500/30">
                  Unsaved local edits
                </span>
              ) : hasUnpublishedChanges ? (
                <span className="px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                  Draft differs from Live
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                  Live matches Draft
                </span>
              )}
              {publishedAt && (
                <span className={isDark ? 'text-slate-500' : 'text-slate-500'}>
                  Published: {new Date(publishedAt).toLocaleString()}
                </span>
              )}
              {updatedAt && (
                <span className={isDark ? 'text-slate-500' : 'text-slate-500'}>
                  Saved: {new Date(updatedAt).toLocaleString()}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeMeta?.previewPath && (
              <a
                href={activeMeta.previewPath}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-200' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
                }`}
              >
                <ExternalLink size={14} /> View Live Page
              </a>
            )}
            <button
              type="button"
              onClick={handleResetPageDefaults}
              disabled={busy || loading || imgBusy}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors disabled:opacity-50 ${
                isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
              }`}
            >
              <RotateCcw size={14} /> Restore Defaults
            </button>
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={busy || loading || imgBusy}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border transition-colors disabled:opacity-50 ${
                isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-white' : 'bg-slate-900 border-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save Draft
            </button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={busy || loading || imgBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm transition-colors disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />}
              Publish Live
            </button>
          </div>
        </div>

        {toast && (
          <div
            role="status"
            className={`mb-5 rounded-xl border px-4 py-3 text-sm font-medium flex items-center gap-2.5 ${
              toast.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle2 size={18} className="shrink-0" /> : <AlertTriangle size={18} className="shrink-0" />}
            <span>{toast.text}</span>
          </div>
        )}

        {loading ? (
          <div className={`rounded-2xl border p-12 text-center ${surfaceCls}`}>
            <Loader2 className="animate-spin mx-auto mb-3 text-primary" size={28} />
            <p className="text-sm font-bold">Loading website layout & content configuration...</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Organized Categorized Sidebar */}
            <aside aria-label="Layout sections" className={`lg:col-span-3 rounded-2xl border p-3 space-y-4 ${surfaceCls}`}>
              {SIDEBAR_GROUPS.map(group => (
                <div key={group.groupLabel} className="space-y-1.5">
                  <div className={`px-2 text-[10px] font-black uppercase tracking-widest ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                    {group.groupLabel}
                  </div>
                  <div className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                    {group.items.map(tab => {
                      const active = tab.key === activeTab;
                      const Icon = tab.icon;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setActiveTab(tab.key)}
                          className={`shrink-0 flex items-start gap-2.5 text-left px-3 py-2.5 rounded-xl transition-colors border ${
                            active
                              ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                              : isDark
                                ? 'border-transparent hover:bg-slate-800/80 text-slate-300'
                                : 'border-transparent hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <Icon size={16} className="shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-bold leading-tight">{tab.label}</div>
                            <div className={`text-[11px] mt-0.5 hidden lg:block leading-snug ${active ? 'opacity-90' : 'opacity-65'}`}>
                              {tab.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </aside>

            {/* Main Organized Content Panel */}
            <main className="lg:col-span-9 space-y-5 min-w-0">
              {/* Active Page Banner */}
              <div className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 ${surfaceCls}`}>
                <div>
                  <span className={`text-[10px] font-black uppercase tracking-widest ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Editing Section
                  </span>
                  <h2 className="text-lg font-black leading-tight">{activeMeta?.label}</h2>
                </div>
                <p className={`text-xs hidden sm:block ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  {activeMeta?.description}
                </p>
              </div>

              {/* 1. GLOBAL WEBSITE SETTINGS */}
              {activeTab === 'site' && (
                <div className="space-y-5">
                  <SectionCard
                    title="Website Identity & Metadata"
                    description="Shared website name, subtitle, and structured schema defaults across the site."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Website Name</label>
                        <input
                          className={inputCls}
                          value={draft.site.websiteName}
                          onChange={e => updateSection('site', { websiteName: e.target.value })}
                          placeholder="Amir Fast Food"
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Shared Brand Subtitle / Tagline</label>
                        <input
                          className={inputCls}
                          value={draft.site.websiteSubtitle}
                          onChange={e => updateSection('site', { websiteSubtitle: e.target.value })}
                        />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Default Brand Logo"
                    description="Upload or paste a default logo URL, then apply it across both Header and Footer if desired."
                    isDark={isDark}
                    actions={
                      <button
                        type="button"
                        onClick={applyGlobalLogoEverywhere}
                        className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90"
                      >
                        Apply to Header & Footer
                      </button>
                    }
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div className="space-y-2">
                        <label className={labelCls}>Default Logo Image</label>
                        <AdminImagePicker
                          folder="layout"
                          value={draft.site.defaultLogoUrl || '/placeholder.webp'}
                          onChange={defaultLogoUrl => updateSection('site', { defaultLogoUrl })}
                          onBusyChange={setImgBusy}
                        />
                        {draft.site.defaultLogoUrl && (
                          <button
                            type="button"
                            onClick={() => updateSection('site', { defaultLogoUrl: '' })}
                            className="text-xs font-bold text-primary hover:underline"
                          >
                            Reset to Built-in Flame Icon
                          </button>
                        )}
                      </div>
                      <div>
                        <label className={labelCls}>Default Logo Alt Text</label>
                        <input
                          className={inputCls}
                          value={draft.site.defaultLogoAlt}
                          onChange={e => updateSection('site', { defaultLogoAlt: e.target.value })}
                        />
                        <p className="text-[11px] text-slate-400 mt-1.5">
                          Used for screen readers and fallback accessibility whenever a custom logo image renders.
                        </p>
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 2. HEADER MANAGEMENT */}
              {activeTab === 'header' && (
                <div className="space-y-4">
                  <div className={`rounded-2xl border p-2 flex flex-wrap gap-1.5 ${surfaceCls}`}>
                    {[
                      { id: 'brand', label: '1. Header Logo & Title' },
                      { id: 'nav', label: '2. Navigation Menus & Mobile' },
                      { id: 'buttons', label: '3. Action Buttons & Utilities' },
                    ].map(st => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setHeaderSubTab(st.id as any)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          headerSubTab === st.id
                            ? 'bg-primary text-primary-foreground'
                            : isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {headerSubTab === 'brand' && (
                    <SectionCard
                      title="Header Branding & Logo"
                      description="Configure the top-left brand emblem, title text, alt text, visibility, and click destination."
                      isDark={isDark}
                      actions={
                        <button
                          type="button"
                          onClick={() => updateSection('header', { logoVisible: !draft.header.logoVisible })}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border ${
                            draft.header.logoVisible
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {draft.header.logoVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                          {draft.header.logoVisible ? 'Logo Visible' : 'Logo Hidden'}
                        </button>
                      }
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                        <div className="space-y-2">
                          <label className={labelCls}>Header Logo Image (Optional Custom Image)</label>
                          <AdminImagePicker
                            folder="layout"
                            value={draft.header.logoImageUrl || '/placeholder.webp'}
                            onChange={logoImageUrl => updateSection('header', { logoImageUrl })}
                            onBusyChange={setImgBusy}
                          />
                          {draft.header.logoImageUrl && (
                            <button
                              type="button"
                              onClick={() => updateSection('header', { logoImageUrl: '' })}
                              className="text-xs font-bold text-primary hover:underline"
                            >
                              Use Default Flame Emblem
                            </button>
                          )}
                        </div>
                        <div className="space-y-3">
                          <div>
                            <label className={labelCls}>Header Brand Title</label>
                            <input
                              className={inputCls}
                              value={draft.header.logoTitle}
                              onChange={e => updateSection('header', { logoTitle: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Header Brand Subtitle</label>
                            <input
                              className={inputCls}
                              value={draft.header.logoSubtitle}
                              onChange={e => updateSection('header', { logoSubtitle: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Logo Image Alt Text</label>
                            <input
                              className={inputCls}
                              value={draft.header.logoImageAlt}
                              onChange={e => updateSection('header', { logoImageAlt: e.target.value })}
                            />
                          </div>
                          <LinkDestinationPicker
                            label="Logo Click Destination"
                            value={draft.header.logoHref}
                            onChange={logoHref => updateSection('header', { logoHref })}
                            isDark={isDark}
                          />
                        </div>
                      </div>
                    </SectionCard>
                  )}

                  {headerSubTab === 'nav' && (
                    <SectionCard
                      title="Navigation Menus (Desktop & Mobile)"
                      description="Add, rename, reorder, hide, or change destinations for header navigation items and the mobile bottom bar."
                      isDark={isDark}
                      actions={
                        <button
                          type="button"
                          onClick={() =>
                            updateSection('header', {
                              navItems: [
                                ...draft.header.navItems,
                                { id: uid('nav'), label: 'New Link', href: '/menu', visible: true, showOnMobile: true },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                        >
                          <Plus size={14} /> Add Nav Item
                        </button>
                      }
                    >
                      <div className="space-y-3">
                        {draft.header.navItems.map((item, idx) => {
                          const updateItem = (patch: Partial<HeaderNavItem>) => {
                            const next = draft.header.navItems.map((n, i) => (i === idx ? { ...n, ...patch } : n));
                            updateSection('header', { navItems: next });
                          };
                          const moveItem = (dir: -1 | 1) => {
                            const next = [...draft.header.navItems];
                            const target = idx + dir;
                            if (target < 0 || target >= next.length) return;
                            [next[idx], next[target]] = [next[target], next[idx]];
                            updateSection('header', { navItems: next });
                          };
                          const removeItem = () => {
                            if (draft.header.navItems.length <= 1) return;
                            updateSection('header', { navItems: draft.header.navItems.filter((_, i) => i !== idx) });
                          };

                          return (
                            <div key={item.id} className={subCardCls}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-mono font-bold opacity-70">Item #{idx + 1}</span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => updateItem({ visible: !item.visible })}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                      item.visible
                                        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  >
                                    {item.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                                    {item.visible ? 'Visible' : 'Hidden'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateItem({ showOnMobile: !item.showOnMobile })}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                      item.showOnMobile
                                        ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                                        : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  >
                                    <Smartphone size={12} />
                                    {item.showOnMobile ? 'Mobile Bar: On' : 'Mobile Bar: Off'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Move ${item.label} up`}
                                    onClick={() => moveItem(-1)}
                                    disabled={idx === 0}
                                    className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30"
                                  >
                                    <ArrowUp size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Move ${item.label} down`}
                                    onClick={() => moveItem(1)}
                                    disabled={idx === draft.header.navItems.length - 1}
                                    className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30"
                                  >
                                    <ArrowDown size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Delete ${item.label}`}
                                    onClick={removeItem}
                                    disabled={draft.header.navItems.length <= 1}
                                    className="p-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10 disabled:opacity-30"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                                <div>
                                  <label className={labelCls}>Menu Label</label>
                                  <input
                                    className={inputCls}
                                    value={item.label}
                                    onChange={e => updateItem({ label: e.target.value })}
                                  />
                                </div>
                                <LinkDestinationPicker
                                  label="Menu Destination"
                                  value={item.href}
                                  onChange={href => updateItem({ href })}
                                  isDark={isDark}
                                  allowActions
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </SectionCard>
                  )}

                  {headerSubTab === 'buttons' && (
                    <div className="space-y-4">
                      <SectionCard
                        title="Built-in Header Controls"
                        description="Show/hide Search, Theme Switcher, AmirBot toggle, and Cart button, or customize button labels & destinations."
                        isDark={isDark}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <label className="flex items-center gap-2.5 text-sm font-semibold cursor-pointer p-3 rounded-xl border border-slate-700/30">
                            <input
                              type="checkbox"
                              checked={draft.header.searchVisible}
                              onChange={e => updateSection('header', { searchVisible: e.target.checked })}
                            />
                            Show Menu Search Icon
                          </label>
                          <label className="flex items-center gap-2.5 text-sm font-semibold cursor-pointer p-3 rounded-xl border border-slate-700/30">
                            <input
                              type="checkbox"
                              checked={draft.header.themeToggleVisible}
                              onChange={e => updateSection('header', { themeToggleVisible: e.target.checked })}
                            />
                            Show Light / Dark Theme Switcher
                          </label>
                          <div className={subCardCls}>
                            <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draft.header.botButtonVisible}
                                onChange={e => updateSection('header', { botButtonVisible: e.target.checked })}
                              />
                              Show AmirBot Header Button
                            </label>
                            <div>
                              <label className={labelCls}>AmirBot Button Accessible Label</label>
                              <input
                                className={inputCls}
                                value={draft.header.botButtonLabel}
                                onChange={e => updateSection('header', { botButtonLabel: e.target.value })}
                              />
                            </div>
                          </div>
                          <div className={subCardCls}>
                            <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draft.header.cartButtonVisible}
                                onChange={e => updateSection('header', { cartButtonVisible: e.target.checked })}
                              />
                              Show Cart Header Button
                            </label>
                            <div>
                              <label className={labelCls}>Cart Button Label Prefix</label>
                              <input
                                className={inputCls}
                                value={draft.header.cartButtonLabel}
                                onChange={e => updateSection('header', { cartButtonLabel: e.target.value })}
                              />
                            </div>
                            <LinkDestinationPicker
                              label="Cart Button Action / Route"
                              value={draft.header.cartButtonHref}
                              onChange={cartButtonHref => updateSection('header', { cartButtonHref })}
                              isDark={isDark}
                              allowActions
                            />
                          </div>
                        </div>
                      </SectionCard>

                      <SectionCard
                        title="Optional Header Promo / CTA Button"
                        description="Display an extra call-to-action pill button inside the top header bar."
                        isDark={isDark}
                      >
                        <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.header.customButton.visible}
                            onChange={e =>
                              updateSection('header', {
                                customButton: { ...draft.header.customButton, visible: e.target.checked },
                              })
                            }
                          />
                          Enable Extra Header CTA Button
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div>
                            <label className={labelCls}>Button Label</label>
                            <input
                              className={inputCls}
                              value={draft.header.customButton.label}
                              onChange={e =>
                                updateSection('header', {
                                  customButton: { ...draft.header.customButton, label: e.target.value },
                                })
                              }
                            />
                          </div>
                          <LinkDestinationPicker
                            label="Button Destination"
                            value={draft.header.customButton.href}
                            onChange={href =>
                              updateSection('header', {
                                customButton: { ...draft.header.customButton, href },
                              })
                            }
                            isDark={isDark}
                            allowActions
                          />
                        </div>
                      </SectionCard>
                    </div>
                  )}
                </div>
              )}

              {/* 3. FOOTER MANAGEMENT */}
              {activeTab === 'footer' && (
                <div className="space-y-4">
                  <div className={`rounded-2xl border p-2 flex flex-wrap gap-1.5 ${surfaceCls}`}>
                    {[
                      { id: 'sections', label: '1. Sections & Branding' },
                      { id: 'menus', label: '2. Menu Columns & Links' },
                      { id: 'contact', label: '3. Contact & Social' },
                      { id: 'legal', label: '4. Copyright & Legal Links' },
                    ].map(st => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setFooterSubTab(st.id as any)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          footerSubTab === st.id
                            ? 'bg-primary text-primary-foreground'
                            : isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {footerSubTab === 'sections' && (
                    <div className="space-y-5">
                      <SectionCard
                        title="Footer Columns Order & Visibility"
                        description="Enable or disable footer columns, or reorder their horizontal layout."
                        isDark={isDark}
                        actions={
                          <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.footer.visible}
                              onChange={e => updateSection('footer', { visible: e.target.checked })}
                            />
                            Footer Enabled Globally
                          </label>
                        }
                      >
                        <div className="space-y-2">
                          {draft.footer.sectionOrder.map((secId, idx) => {
                            const info = FOOTER_SECTION_LABELS[secId];
                            const isVisible =
                              secId === 'brand'
                                ? draft.footer.brand.visible
                                : secId === 'menus'
                                  ? draft.footer.menusSectionVisible
                                  : secId === 'social'
                                    ? draft.footer.socialSectionVisible
                                    : draft.footer.contactSectionVisible;

                            const toggleSection = () => {
                              if (secId === 'brand') {
                                updateSection('footer', { brand: { ...draft.footer.brand, visible: !isVisible } });
                              } else if (secId === 'menus') {
                                updateSection('footer', { menusSectionVisible: !isVisible });
                              } else if (secId === 'social') {
                                updateSection('footer', { socialSectionVisible: !isVisible });
                              } else {
                                updateSection('footer', { contactSectionVisible: !isVisible });
                              }
                            };

                            const moveFooterSec = (dir: -1 | 1) => {
                              const next = [...draft.footer.sectionOrder];
                              const target = idx + dir;
                              if (target < 0 || target >= next.length) return;
                              [next[idx], next[target]] = [next[target], next[idx]];
                              updateSection('footer', { sectionOrder: next });
                            };

                            return (
                              <div key={secId} className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                                <div className="min-w-0">
                                  <div className="text-sm font-bold">{idx + 1}. {info.title}</div>
                                  <div className="text-[11px] opacity-65">{info.subtitle}</div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={toggleSection}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                      isVisible
                                        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  >
                                    {isVisible ? <Eye size={12} /> : <EyeOff size={12} />}
                                    {isVisible ? 'Visible' : 'Hidden'}
                                  </button>
                                  <button type="button" onClick={() => moveFooterSec(-1)} disabled={idx === 0} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                                    <ArrowUp size={13} />
                                  </button>
                                  <button type="button" onClick={() => moveFooterSec(1)} disabled={idx === draft.footer.sectionOrder.length - 1} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                                    <ArrowDown size={13} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </SectionCard>

                      <SectionCard
                        title="Footer Branding & Description"
                        description="Customize the footer logo image, emblem toggle, brand title, alt text, link, and summary paragraph."
                        isDark={isDark}
                        actions={
                          <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.footer.brand.showLogo}
                              onChange={e =>
                                updateSection('footer', { brand: { ...draft.footer.brand, showLogo: e.target.checked } })
                              }
                            />
                            Show Logo Icon / Image
                          </label>
                        }
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="space-y-2">
                            <label className={labelCls}>Footer Logo Image (Optional Custom Image)</label>
                            <AdminImagePicker
                              folder="layout"
                              value={draft.footer.brand.logoImageUrl || '/placeholder.webp'}
                              onChange={logoImageUrl =>
                                updateSection('footer', { brand: { ...draft.footer.brand, logoImageUrl } })
                              }
                              onBusyChange={setImgBusy}
                            />
                            {draft.footer.brand.logoImageUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSection('footer', { brand: { ...draft.footer.brand, logoImageUrl: '' } })
                                }
                                className="text-xs font-bold text-primary hover:underline"
                              >
                                Use Default Flame Emblem
                              </button>
                            )}
                          </div>
                          <div className="space-y-3">
                            <div>
                              <label className={labelCls}>Footer Logo Title</label>
                              <input
                                className={inputCls}
                                value={draft.footer.brand.logoTitle}
                                onChange={e =>
                                  updateSection('footer', { brand: { ...draft.footer.brand, logoTitle: e.target.value } })
                                }
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Footer Logo Subtitle</label>
                              <input
                                className={inputCls}
                                value={draft.footer.brand.logoSubtitle}
                                onChange={e =>
                                  updateSection('footer', { brand: { ...draft.footer.brand, logoSubtitle: e.target.value } })
                                }
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Logo Image Alt Text</label>
                              <input
                                className={inputCls}
                                value={draft.footer.brand.logoImageAlt}
                                onChange={e =>
                                  updateSection('footer', { brand: { ...draft.footer.brand, logoImageAlt: e.target.value } })
                                }
                              />
                            </div>
                            <LinkDestinationPicker
                              label="Footer Logo Destination"
                              value={draft.footer.brand.logoHref}
                              onChange={logoHref =>
                                updateSection('footer', { brand: { ...draft.footer.brand, logoHref } })
                              }
                              isDark={isDark}
                            />
                            <div>
                              <label className={labelCls}>Brand Description</label>
                              <textarea
                                rows={2}
                                className={inputCls}
                                value={draft.footer.brand.description}
                                onChange={e =>
                                  updateSection('footer', { brand: { ...draft.footer.brand, description: e.target.value } })
                                }
                              />
                            </div>
                          </div>
                        </div>
                      </SectionCard>
                    </div>
                  )}

                  {footerSubTab === 'menus' && (
                    <SectionCard
                      title="Footer Menu Columns & Links"
                      description="Create multiple link columns (e.g. Links, Quick Orders), add menu items, reorder, hide, and choose pages from the dropdown."
                      isDark={isDark}
                      actions={
                        draft.footer.menuColumns.length < 4 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateSection('footer', {
                                menuColumns: [
                                  ...draft.footer.menuColumns,
                                  {
                                    id: uid('fcol'),
                                    title: 'More Links',
                                    visible: true,
                                    links: [{ id: uid('fl'), label: 'Menu', href: '/menu', visible: true }],
                                  },
                                ],
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                          >
                            <Plus size={14} /> Add Menu Column
                          </button>
                        )
                      }
                    >
                      <div className="space-y-5">
                        {draft.footer.menuColumns.map((col, colIdx) => {
                          const updateCol = (patch: Partial<FooterMenuColumn>) => {
                            const next = draft.footer.menuColumns.map((c, i) => (i === colIdx ? { ...c, ...patch } : c));
                            updateSection('footer', { menuColumns: next });
                          };
                          const moveCol = (dir: -1 | 1) => {
                            const next = [...draft.footer.menuColumns];
                            const target = colIdx + dir;
                            if (target < 0 || target >= next.length) return;
                            [next[colIdx], next[target]] = [next[target], next[colIdx]];
                            updateSection('footer', { menuColumns: next });
                          };
                          const deleteCol = () => {
                            if (draft.footer.menuColumns.length <= 1) return;
                            updateSection('footer', { menuColumns: draft.footer.menuColumns.filter((_, i) => i !== colIdx) });
                          };
                          const addLinkToCol = () => {
                            updateCol({
                              links: [...col.links, { id: uid('fl'), label: 'New Link', href: '/menu', visible: true }],
                            });
                          };

                          return (
                            <div key={col.id} className={subCardCls}>
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-700/20">
                                <div className="flex-1 min-w-[180px]">
                                  <label className={labelCls}>Column #{colIdx + 1} Heading</label>
                                  <input
                                    className={inputCls}
                                    value={col.title}
                                    onChange={e => updateCol({ title: e.target.value })}
                                  />
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 pt-4">
                                  <button
                                    type="button"
                                    onClick={() => updateCol({ visible: !col.visible })}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                      col.visible
                                        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  >
                                    {col.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                                    {col.visible ? 'Visible' : 'Hidden'}
                                  </button>
                                  <button type="button" onClick={() => moveCol(-1)} disabled={colIdx === 0} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                                    <ArrowUp size={13} />
                                  </button>
                                  <button type="button" onClick={() => moveCol(1)} disabled={colIdx === draft.footer.menuColumns.length - 1} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                                    <ArrowDown size={13} />
                                  </button>
                                  <button type="button" onClick={deleteCol} disabled={draft.footer.menuColumns.length <= 1} className="p-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10 disabled:opacity-30">
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>

                              <div className="space-y-3">
                                {col.links.map((lnk, lIdx) => {
                                  const updateLnk = (patch: Partial<FooterLinkItem>) => {
                                    updateCol({ links: col.links.map((x, j) => (j === lIdx ? { ...x, ...patch } : x)) });
                                  };
                                  const moveLnk = (dir: -1 | 1) => {
                                    const next = [...col.links];
                                    const target = lIdx + dir;
                                    if (target < 0 || target >= next.length) return;
                                    [next[lIdx], next[target]] = [next[target], next[lIdx]];
                                    updateCol({ links: next });
                                  };
                                  return (
                                    <div key={lnk.id} className={`rounded-xl border p-3 space-y-2 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-mono opacity-60">Link #{lIdx + 1}</span>
                                        <div className="flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() => updateLnk({ visible: !lnk.visible })}
                                            className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                                              lnk.visible ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
                                            }`}
                                          >
                                            {lnk.visible ? 'Visible' : 'Hidden'}
                                          </button>
                                          <button type="button" onClick={() => moveLnk(-1)} disabled={lIdx === 0} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                            <ArrowUp size={12} />
                                          </button>
                                          <button type="button" onClick={() => moveLnk(1)} disabled={lIdx === col.links.length - 1} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                            <ArrowDown size={12} />
                                          </button>
                                          <button type="button" onClick={() => updateCol({ links: col.links.filter((_, j) => j !== lIdx) })} className="p-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10">
                                            <Trash2 size={12} />
                                          </button>
                                        </div>
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                                        <div>
                                          <label className={labelCls}>Link Label</label>
                                          <input
                                            className={inputCls}
                                            value={lnk.label}
                                            onChange={e => updateLnk({ label: e.target.value })}
                                          />
                                        </div>
                                        <LinkDestinationPicker
                                          label="Destination"
                                          value={lnk.href}
                                          onChange={href => updateLnk({ href })}
                                          isDark={isDark}
                                          allowActions
                                          allowContactSchemes
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                                <button
                                  type="button"
                                  onClick={addLinkToCol}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-primary/40 text-primary text-xs font-bold hover:bg-primary/10"
                                >
                                  <Plus size={13} /> Add Link to {col.title}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </SectionCard>
                  )}

                  {footerSubTab === 'contact' && (
                    <div className="space-y-5">
                      <SectionCard
                        title="Footer Contact Details"
                        description="Manage phone numbers (tel:), emails (mailto:), addresses, and hours shown in the footer Contact column."
                        isDark={isDark}
                        actions={
                          <button
                            type="button"
                            onClick={() =>
                              updateSection('footer', {
                                contactItems: [
                                  ...draft.footer.contactItems,
                                  { id: uid('cnt'), type: 'email', label: 'orders@amirfastfood.com', href: 'mailto:orders@amirfastfood.com', visible: true },
                                ],
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                          >
                            <Plus size={14} /> Add Contact Row
                          </button>
                        }
                      >
                        <div>
                          <label className={labelCls}>Contact Column Heading</label>
                          <input
                            className={inputCls}
                            value={draft.footer.contactTitle}
                            onChange={e => updateSection('footer', { contactTitle: e.target.value })}
                          />
                        </div>
                        <div className="space-y-3">
                          {draft.footer.contactItems.map((cnt, idx) => {
                            const updateCnt = (patch: Partial<FooterContactItem>) => {
                              updateSection('footer', {
                                contactItems: draft.footer.contactItems.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
                              });
                            };
                            const moveCnt = (dir: -1 | 1) => {
                              const next = [...draft.footer.contactItems];
                              const target = idx + dir;
                              if (target < 0 || target >= next.length) return;
                              [next[idx], next[target]] = [next[target], next[idx]];
                              updateSection('footer', { contactItems: next });
                            };
                            return (
                              <div key={cnt.id} className={subCardCls}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-mono opacity-65">Contact #{idx + 1}</span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => updateCnt({ visible: !cnt.visible })}
                                      className={`px-2 py-0.5 rounded text-xs font-bold border ${
                                        cnt.visible ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
                                      }`}
                                    >
                                      {cnt.visible ? 'Visible' : 'Hidden'}
                                    </button>
                                    <button type="button" onClick={() => moveCnt(-1)} disabled={idx === 0} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowUp size={12} />
                                    </button>
                                    <button type="button" onClick={() => moveCnt(1)} disabled={idx === draft.footer.contactItems.length - 1} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateSection('footer', { contactItems: draft.footer.contactItems.filter((_, i) => i !== idx) })}
                                      className="p-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                                  <div>
                                    <label className={labelCls}>Icon / Type</label>
                                    <select
                                      className={inputCls}
                                      value={cnt.type}
                                      onChange={e => updateCnt({ type: e.target.value as ContactItemType })}
                                    >
                                      <option value="phone">Phone</option>
                                      <option value="email">Email</option>
                                      <option value="address">Address / Location</option>
                                      <option value="hours">Operational Hours</option>
                                      <option value="custom">Custom Detail</option>
                                    </select>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className={labelCls}>Display Text</label>
                                    <input
                                      className={inputCls}
                                      value={cnt.label}
                                      onChange={e => updateCnt({ label: e.target.value })}
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <LinkDestinationPicker
                                      label="Action / Link (Optional)"
                                      value={cnt.href}
                                      onChange={href => updateCnt({ href })}
                                      isDark={isDark}
                                      allowActions
                                      allowContactSchemes
                                      allowEmpty
                                    />
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </SectionCard>

                      <SectionCard
                        title="Footer Social Media Links"
                        description="Manage platform icons, accessibility labels, destination URLs, visibility, and order."
                        isDark={isDark}
                        actions={
                          <button
                            type="button"
                            onClick={() =>
                              updateSection('footer', {
                                socialLinks: [
                                  ...draft.footer.socialLinks,
                                  { id: uid('soc'), platform: 'instagram', label: 'Instagram', url: 'https://instagram.com/', visible: true },
                                ],
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                          >
                            <Plus size={14} /> Add Social Link
                          </button>
                        }
                      >
                        <div>
                          <label className={labelCls}>Social Column Heading</label>
                          <input
                            className={inputCls}
                            value={draft.footer.socialTitle}
                            onChange={e => updateSection('footer', { socialTitle: e.target.value })}
                          />
                        </div>
                        <div className="space-y-3">
                          {draft.footer.socialLinks.map((soc, idx) => {
                            const updateSoc = (patch: Partial<FooterSocialItem>) => {
                              updateSection('footer', {
                                socialLinks: draft.footer.socialLinks.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
                              });
                            };
                            const moveSoc = (dir: -1 | 1) => {
                              const next = [...draft.footer.socialLinks];
                              const target = idx + dir;
                              if (target < 0 || target >= next.length) return;
                              [next[idx], next[target]] = [next[target], next[idx]];
                              updateSection('footer', { socialLinks: next });
                            };
                            return (
                              <div key={soc.id} className={subCardCls}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-mono opacity-65">Social #{idx + 1}</span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => updateSoc({ visible: !soc.visible })}
                                      className={`px-2 py-0.5 rounded text-xs font-bold border ${
                                        soc.visible ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
                                      }`}
                                    >
                                      {soc.visible ? 'Visible' : 'Hidden'}
                                    </button>
                                    <button type="button" onClick={() => moveSoc(-1)} disabled={idx === 0} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowUp size={12} />
                                    </button>
                                    <button type="button" onClick={() => moveSoc(1)} disabled={idx === draft.footer.socialLinks.length - 1} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateSection('footer', { socialLinks: draft.footer.socialLinks.filter((_, i) => i !== idx) })}
                                      className="p-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                                  <div>
                                    <label className={labelCls}>Platform Icon</label>
                                    <select
                                      className={inputCls}
                                      value={soc.platform}
                                      onChange={e => updateSoc({ platform: e.target.value as SocialPlatform })}
                                    >
                                      <option value="facebook">Facebook</option>
                                      <option value="whatsapp">WhatsApp</option>
                                      <option value="instagram">Instagram</option>
                                      <option value="tiktok">TikTok</option>
                                      <option value="youtube">YouTube</option>
                                      <option value="x">X (Twitter)</option>
                                      <option value="website">Website / Other</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label className={labelCls}>Accessible Label</label>
                                    <input
                                      className={inputCls}
                                      value={soc.label}
                                      onChange={e => updateSoc({ label: e.target.value })}
                                    />
                                  </div>
                                  <LinkDestinationPicker
                                    label="Profile / Social URL"
                                    value={soc.url}
                                    onChange={url => updateSoc({ url })}
                                    isDark={isDark}
                                    externalOnly
                                    placeholder="https://instagram.com/..."
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </SectionCard>
                    </div>
                  )}

                  {footerSubTab === 'legal' && (
                    <div className="space-y-5">
                      <SectionCard
                        title="Bottom Copyright Bar"
                        description="Configure footer copyright text and automatic current-year substitution."
                        isDark={isDark}
                        actions={
                          <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.footer.bottomBarVisible}
                              onChange={e => updateSection('footer', { bottomBarVisible: e.target.checked })}
                            />
                            Show Bottom Bar
                          </label>
                        }
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                          <div>
                            <label className={labelCls}>Copyright Text</label>
                            <input
                              className={inputCls}
                              value={draft.footer.copyrightText}
                              onChange={e => updateSection('footer', { copyrightText: e.target.value })}
                            />
                          </div>
                          <label className="inline-flex items-center gap-2 text-sm font-semibold cursor-pointer pt-3">
                            <input
                              type="checkbox"
                              checked={draft.footer.autoCurrentYear}
                              onChange={e => updateSection('footer', { autoCurrentYear: e.target.checked })}
                            />
                            Auto-replace year ({`{year}`} or 20xx) with current year
                          </label>
                        </div>
                      </SectionCard>

                      <SectionCard
                        title="Footer Legal & Policy Links"
                        description="Customize bottom legal links (Terms of Use, Privacy Policy, etc.), labels, order, and visibility."
                        isDark={isDark}
                        actions={
                          <button
                            type="button"
                            onClick={() =>
                              updateSection('footer', {
                                legalLinks: [
                                  ...draft.footer.legalLinks,
                                  { id: uid('leg'), label: 'Locations', href: '/locations', visible: true },
                                ],
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
                          >
                            <Plus size={14} /> Add Legal Link
                          </button>
                        }
                      >
                        <div className="space-y-3">
                          {draft.footer.legalLinks.map((leg, idx) => {
                            const updateLeg = (patch: Partial<FooterLinkItem>) => {
                              updateSection('footer', {
                                legalLinks: draft.footer.legalLinks.map((x, i) => (i === idx ? { ...x, ...patch } : x)),
                              });
                            };
                            const moveLeg = (dir: -1 | 1) => {
                              const next = [...draft.footer.legalLinks];
                              const target = idx + dir;
                              if (target < 0 || target >= next.length) return;
                              [next[idx], next[target]] = [next[target], next[idx]];
                              updateSection('footer', { legalLinks: next });
                            };
                            return (
                              <div key={leg.id} className={subCardCls}>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-mono opacity-65">Legal Link #{idx + 1}</span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => updateLeg({ visible: !leg.visible })}
                                      className={`px-2 py-0.5 rounded text-xs font-bold border ${
                                        leg.visible ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
                                      }`}
                                    >
                                      {leg.visible ? 'Visible' : 'Hidden'}
                                    </button>
                                    <button type="button" onClick={() => moveLeg(-1)} disabled={idx === 0} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowUp size={12} />
                                    </button>
                                    <button type="button" onClick={() => moveLeg(1)} disabled={idx === draft.footer.legalLinks.length - 1} className="p-1 rounded border border-slate-700/40 disabled:opacity-30">
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateSection('footer', { legalLinks: draft.footer.legalLinks.filter((_, i) => i !== idx) })}
                                      disabled={draft.footer.legalLinks.length <= 1}
                                      className="p-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10 disabled:opacity-30"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                                  <div>
                                    <label className={labelCls}>Link Text</label>
                                    <input
                                      className={inputCls}
                                      value={leg.label}
                                      onChange={e => updateLeg({ label: e.target.value })}
                                    />
                                  </div>
                                  <LinkDestinationPicker
                                    label="Destination"
                                    value={leg.href}
                                    onChange={href => updateLeg({ href })}
                                    isDark={isDark}
                                    allowActions
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </SectionCard>
                    </div>
                  )}
                </div>
              )}

              {/* 4. LOCATION SETTINGS */}
              {activeTab === 'locations' && (
                <div className="space-y-5">
                  <SectionCard
                    title="Map Location Link & Directions Controls"
                    description="Configure the exact map destination URL independently of displayed address text."
                    isDark={isDark}
                  >
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label htmlFor="map-location-link" className={labelCls}>Map Location Link (Destination URL)</label>
                          <button
                            type="button"
                            onClick={() => updateSection('locations', { mapDestinationUrl: DEFAULT_MAP_DESTINATION_URL })}
                            className="text-[11px] font-bold text-primary hover:underline"
                          >
                            Reset Default Coordinates Link
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            id="map-location-link"
                            type="url"
                            className={`${inputCls} ${mapUrlError ? 'border-red-500 focus:border-red-500' : ''}`}
                            value={draft.locations.mapDestinationUrl}
                            onChange={e => updateSection('locations', { mapDestinationUrl: e.target.value })}
                            placeholder="https://www.google.com/maps/dir/?api=1&destination=..."
                          />
                          {!mapUrlError && draft.locations.mapDestinationUrl.startsWith('http') && (
                            <a
                              href={draft.locations.mapDestinationUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`shrink-0 inline-flex items-center gap-1 px-3 py-2.5 rounded-xl border text-xs font-bold ${
                                isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-200' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
                              }`}
                            >
                              <ExternalLink size={14} /> Test Map Link
                            </a>
                          )}
                        </div>
                        {mapUrlError ? (
                          <p role="alert" className="text-xs text-red-500 font-semibold mt-1">{mapUrlError}</p>
                        ) : (
                          <p className="text-[11px] text-slate-400 mt-1">
                            Editing the address text below does not overwrite this URL. Accepts secure https:// or http:// map URLs.
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className={subCardCls}>
                          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.locations.showDirectionsButton}
                              onChange={e => updateSection('locations', { showDirectionsButton: e.target.checked })}
                            />
                            Show Primary Map Directions Button
                          </label>
                          <div>
                            <label className={labelCls}>Directions Button Label</label>
                            <input
                              className={inputCls}
                              value={draft.locations.directionsLabel}
                              onChange={e => updateSection('locations', { directionsLabel: e.target.value })}
                            />
                          </div>
                        </div>

                        <div className={subCardCls}>
                          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.locations.showMap}
                              onChange={e => updateSection('locations', { showMap: e.target.checked })}
                            />
                            Show Interactive Map Embed
                          </label>
                          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.locations.showMapOverlayButton}
                              onChange={e => updateSection('locations', { showMapOverlayButton: e.target.checked })}
                            />
                            Show Map Overlay Button
                          </label>
                          <div>
                            <label className={labelCls}>Map Overlay Button Label</label>
                            <input
                              className={inputCls}
                              value={draft.locations.mapOverlayButtonLabel}
                              onChange={e => updateSection('locations', { mapOverlayButtonLabel: e.target.value })}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Branch Headings, Address Text & Details"
                    description="Displayed location text on the public Location page."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Page Heading</label>
                        <input className={inputCls} value={draft.locations.heading} onChange={e => updateSection('locations', { heading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Page Subheading</label>
                        <input className={inputCls} value={draft.locations.subheading} onChange={e => updateSection('locations', { subheading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Branch Card Title</label>
                        <input className={inputCls} value={draft.locations.cardTitle} onChange={e => updateSection('locations', { cardTitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Delivery Subtitle</label>
                        <input className={inputCls} value={draft.locations.deliverySubtitle} onChange={e => updateSection('locations', { deliverySubtitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Address Field Label</label>
                        <input className={inputCls} value={draft.locations.addressLabel} onChange={e => updateSection('locations', { addressLabel: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Displayed Address Text</label>
                        <input className={inputCls} value={draft.locations.addressText} onChange={e => updateSection('locations', { addressText: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Hours Field Label</label>
                        <input className={inputCls} value={draft.locations.hoursLabel} onChange={e => updateSection('locations', { hoursLabel: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Displayed Operational Hours</label>
                        <input className={inputCls} value={draft.locations.hoursText} onChange={e => updateSection('locations', { hoursText: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Phone Field Label</label>
                        <input className={inputCls} value={draft.locations.phoneLabel} onChange={e => updateSection('locations', { phoneLabel: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Displayed Phone Number</label>
                        <input className={inputCls} value={draft.locations.phoneText} onChange={e => updateSection('locations', { phoneText: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Location Action Button & SEO Settings"
                    description="Primary action button destination and search-engine metadata for /locations."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className={labelCls}>Primary CTA Label</label>
                        <input className={inputCls} value={draft.locations.primaryCtaLabel} onChange={e => updateSection('locations', { primaryCtaLabel: e.target.value })} />
                      </div>
                      <LinkDestinationPicker
                        label="Primary CTA Destination"
                        value={draft.locations.primaryCtaHref}
                        onChange={primaryCtaHref => updateSection('locations', { primaryCtaHref })}
                        isDark={isDark}
                        allowActions
                      />
                      <div>
                        <label className={labelCls}>SEO Title</label>
                        <input className={inputCls} value={draft.locations.seoTitle} onChange={e => updateSection('locations', { seoTitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>SEO Meta Description</label>
                        <input className={inputCls} value={draft.locations.seoDescription} onChange={e => updateSection('locations', { seoDescription: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 5. HOME PAGE */}
              {activeTab === 'home' && (
                <div className="space-y-5">
                  <SectionCard
                    title="Home Page Section Order & Visibility"
                    description="Reorder sections top-to-bottom or hide individual blocks from the landing page."
                    isDark={isDark}
                  >
                    <div className="space-y-2">
                      {draft.home.sectionOrder.map((secId, idx) => {
                        const visibleKey =
                          secId === 'hero'
                            ? 'heroVisible'
                            : secId === 'categories'
                              ? 'categoriesVisible'
                              : secId === 'highlights'
                                ? 'highlightsVisible'
                                : 'ctaVisible';
                        const isVisible = draft.home[visibleKey];
                        return (
                          <div
                            key={secId}
                            className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border ${
                              isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <span className="text-xs font-mono font-bold opacity-60 w-5">{idx + 1}.</span>
                              <span className="text-sm font-bold">{HOME_SECTION_LABELS[secId]}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => updateSection('home', { [visibleKey]: !isVisible })}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                  isVisible
                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                    : isDark ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-200 text-slate-600 border-slate-300'
                                }`}
                              >
                                {isVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                                {isVisible ? 'Visible' : 'Hidden'}
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${HOME_SECTION_LABELS[secId]} up`}
                                onClick={() => moveHomeSection(idx, -1)}
                                disabled={idx === 0}
                                className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30"
                              >
                                <ArrowUp size={14} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${HOME_SECTION_LABELS[secId]} down`}
                                onClick={() => moveHomeSection(idx, 1)}
                                disabled={idx === draft.home.sectionOrder.length - 1}
                                className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30"
                              >
                                <ArrowDown size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Hero Banner Text & Buttons"
                    description="Primary hero headlines, badges, and call-to-action button destinations."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className={labelCls}>Hero Eyebrow</label>
                        <input className={inputCls} value={draft.home.heroEyebrow} onChange={e => updateSection('home', { heroEyebrow: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Hero Heading</label>
                        <input className={inputCls} value={draft.home.heroHeading} onChange={e => updateSection('home', { heroHeading: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Hero Subheading</label>
                        <textarea rows={2} className={inputCls} value={draft.home.heroSubheading} onChange={e => updateSection('home', { heroSubheading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Primary Button Label</label>
                        <input className={inputCls} value={draft.home.primaryCtaLabel} onChange={e => updateSection('home', { primaryCtaLabel: e.target.value })} />
                      </div>
                      <LinkDestinationPicker
                        label="Primary Button Destination"
                        value={draft.home.primaryCtaHref}
                        onChange={primaryCtaHref => updateSection('home', { primaryCtaHref })}
                        isDark={isDark}
                        allowActions
                      />
                      <div>
                        <label className={labelCls}>Secondary Button Label</label>
                        <input className={inputCls} value={draft.home.secondaryCtaLabel} onChange={e => updateSection('home', { secondaryCtaLabel: e.target.value })} />
                      </div>
                      <LinkDestinationPicker
                        label="Secondary Button Destination"
                        value={draft.home.secondaryCtaHref}
                        onChange={secondaryCtaHref => updateSection('home', { secondaryCtaHref })}
                        isDark={isDark}
                        allowActions
                      />
                      <div>
                        <label className={labelCls}>Location Badge</label>
                        <input className={inputCls} value={draft.home.locationBadgeText} onChange={e => updateSection('home', { locationBadgeText: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>ETA Badge</label>
                        <input className={inputCls} value={draft.home.etaBadgeText} onChange={e => updateSection('home', { etaBadgeText: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Hero Image & Media"
                    description="Upload or provide a secure HTTPS image URL for the landing hero showcase."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className={labelCls}>Hero Artwork</label>
                        <AdminImagePicker
                          folder="layout"
                          value={draft.home.heroImageUrl}
                          onChange={heroImageUrl => updateSection('home', { heroImageUrl })}
                          onBusyChange={setImgBusy}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Hero Image Alt Text</label>
                        <input className={inputCls} value={draft.home.heroImageAlt} onChange={e => updateSection('home', { heroImageAlt: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Categories, Highlights & Bottom CTA Content"
                    description="Headings above categories/highlights and the bottom conversion banner."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className={labelCls}>Categories Eyebrow</label>
                        <input className={inputCls} value={draft.home.categoriesEyebrow} onChange={e => updateSection('home', { categoriesEyebrow: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Categories Heading</label>
                        <input className={inputCls} value={draft.home.categoriesHeading} onChange={e => updateSection('home', { categoriesHeading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Highlights Eyebrow</label>
                        <input className={inputCls} value={draft.home.highlightsEyebrow} onChange={e => updateSection('home', { highlightsEyebrow: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Highlights Heading</label>
                        <input className={inputCls} value={draft.home.highlightsHeading} onChange={e => updateSection('home', { highlightsHeading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Bottom CTA Heading</label>
                        <input className={inputCls} value={draft.home.ctaHeading} onChange={e => updateSection('home', { ctaHeading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Bottom CTA Subheading</label>
                        <input className={inputCls} value={draft.home.ctaSubheading} onChange={e => updateSection('home', { ctaSubheading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Bottom CTA Button Label</label>
                        <input className={inputCls} value={draft.home.ctaButtonLabel} onChange={e => updateSection('home', { ctaButtonLabel: e.target.value })} />
                      </div>
                      <LinkDestinationPicker
                        label="Bottom CTA Button Destination"
                        value={draft.home.ctaButtonHref}
                        onChange={ctaButtonHref => updateSection('home', { ctaButtonHref })}
                        isDark={isDark}
                        allowActions
                      />
                    </div>
                  </SectionCard>

                  <SectionCard title="Home Page SEO Settings" isDark={isDark}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>SEO Page Title</label>
                        <input className={inputCls} value={draft.home.seoTitle} onChange={e => updateSection('home', { seoTitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>SEO Meta Description</label>
                        <input className={inputCls} value={draft.home.seoDescription} onChange={e => updateSection('home', { seoDescription: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 6. MENU PAGE */}
              {activeTab === 'menu' && (
                <div className="space-y-5">
                  <SectionCard
                    title="Menu Page Headings & Display Options"
                    description="Customize /menu header text and toggle optional subheading and opening hours pill."
                    isDark={isDark}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Menu Heading</label>
                        <input className={inputCls} value={draft.menu.heading} onChange={e => updateSection('menu', { heading: e.target.value })} />
                      </div>
                      <div className="flex flex-wrap items-end gap-4 pb-1">
                        <label className="inline-flex items-center gap-2 text-sm font-semibold cursor-pointer">
                          <input type="checkbox" checked={draft.menu.showSubheading} onChange={e => updateSection('menu', { showSubheading: e.target.checked })} />
                          Show Subheading
                        </label>
                        <label className="inline-flex items-center gap-2 text-sm font-semibold cursor-pointer">
                          <input type="checkbox" checked={draft.menu.showHoursBadge} onChange={e => updateSection('menu', { showHoursBadge: e.target.checked })} />
                          Show Shop Hours Pill
                        </label>
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Menu Subheading</label>
                        <input className={inputCls} value={draft.menu.subheading} onChange={e => updateSection('menu', { subheading: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard title="Empty Search State & Menu SEO" isDark={isDark}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Empty Search Title</label>
                        <input className={inputCls} value={draft.menu.emptySearchTitle} onChange={e => updateSection('menu', { emptySearchTitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Empty Search Subtitle</label>
                        <input className={inputCls} value={draft.menu.emptySearchSubtitle} onChange={e => updateSection('menu', { emptySearchSubtitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>SEO Page Title</label>
                        <input className={inputCls} value={draft.menu.seoTitle} onChange={e => updateSection('menu', { seoTitle: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>SEO Meta Description</label>
                        <input className={inputCls} value={draft.menu.seoDescription} onChange={e => updateSection('menu', { seoDescription: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 7. HIGHLIGHTS & PROMO */}
              {activeTab === 'highlights' && (
                <div className="space-y-5">
                  <SectionCard
                    title="Top Promotional Strip"
                    description="Optional announcement banner displayed above the Home hero section."
                    isDark={isDark}
                  >
                    <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.highlights.promoBannerEnabled}
                        onChange={e => updateSection('highlights', { promoBannerEnabled: e.target.checked })}
                      />
                      Enable Top Promo Strip on Home Page
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                      <div>
                        <label className={labelCls}>Promo Banner Text</label>
                        <input
                          className={inputCls}
                          value={draft.highlights.promoBannerText}
                          onChange={e => updateSection('highlights', { promoBannerText: e.target.value })}
                          placeholder="e.g. Free delivery on orders within 5 km!"
                        />
                      </div>
                      <LinkDestinationPicker
                        label="Promo Banner Destination"
                        value={draft.highlights.promoBannerHref}
                        onChange={promoBannerHref => updateSection('highlights', { promoBannerHref })}
                        isDark={isDark}
                        allowActions
                      />
                    </div>
                  </SectionCard>

                  <SectionCard
                    title="Category Card Subtitles"
                    description="Short tagline shown under each category name in the Home Page category scroller."
                    isDark={isDark}
                  >
                    <div>
                      <label className={labelCls}>Fallback Category Subtitle</label>
                      <input
                        className={inputCls}
                        value={draft.highlights.fallbackSubtitle}
                        onChange={e => updateSection('highlights', { fallbackSubtitle: e.target.value })}
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      {(categories.length > 0
                        ? categories.map(c => ({ id: c.id, name: c.name }))
                        : Object.keys(draft.highlights.categorySubtitles).map(id => ({ id, name: id }))
                      ).map(cat => (
                        <div key={cat.id}>
                          <label className={labelCls}>{cat.name}</label>
                          <input
                            className={inputCls}
                            value={draft.highlights.categorySubtitles[cat.id] ?? ''}
                            placeholder={draft.highlights.fallbackSubtitle}
                            onChange={e =>
                              updateSection('highlights', {
                                categorySubtitles: {
                                  ...draft.highlights.categorySubtitles,
                                  [cat.id]: e.target.value,
                                },
                              })
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 8. CART & AMIRBOT PAGES */}
              {activeTab === 'cart' && (
                <div className="space-y-5">
                  <SectionCard title="Cart Page (/cart)" isDark={isDark}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Cart Page Heading</label>
                        <input className={inputCls} value={draft.cart.cartHeading} onChange={e => updateSection('cart', { cartHeading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>Cart Button Label</label>
                        <input className={inputCls} value={draft.cart.cartButtonLabel} onChange={e => updateSection('cart', { cartButtonLabel: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Cart Description</label>
                        <input className={inputCls} value={draft.cart.cartDescription} onChange={e => updateSection('cart', { cartDescription: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>

                  <SectionCard title="AmirBot Landing Page (/chat)" isDark={isDark}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>AmirBot Heading</label>
                        <input className={inputCls} value={draft.cart.chatHeading} onChange={e => updateSection('cart', { chatHeading: e.target.value })} />
                      </div>
                      <div>
                        <label className={labelCls}>AmirBot Button Label</label>
                        <input className={inputCls} value={draft.cart.chatButtonLabel} onChange={e => updateSection('cart', { chatButtonLabel: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>AmirBot Subheading</label>
                        <input className={inputCls} value={draft.cart.chatSubheading} onChange={e => updateSection('cart', { chatSubheading: e.target.value })} />
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )}

              {/* 9 & 10. TERMS & PRIVACY */}
              {(activeTab === 'terms' || activeTab === 'privacy') && (
                <LegalSectionsEditor
                  pageKey={activeTab}
                  value={draft[activeTab]}
                  isDark={isDark}
                  inputCls={inputCls}
                  labelCls={labelCls}
                  onChange={nextVal => updateSection(activeTab, nextVal)}
                />
              )}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}

function LegalSectionsEditor({
  pageKey,
  value,
  isDark,
  inputCls,
  labelCls,
  onChange,
}: {
  pageKey: 'terms' | 'privacy';
  value: SiteLayoutConfig['terms'];
  isDark: boolean;
  inputCls: string;
  labelCls: string;
  onChange: (patch: Partial<SiteLayoutConfig['terms']>) => void;
}) {
  const moveSection = (idx: number, dir: -1 | 1) => {
    const next = [...value.sections];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange({ sections: next });
  };

  const updateOne = (idx: number, patch: Partial<LayoutContentSection>) => {
    const next = value.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    onChange({ sections: next });
  };

  const addSection = () => {
    const id = `${pageKey}_${Date.now().toString(36)}`;
    onChange({
      sections: [
        ...value.sections,
        { id, title: `${value.sections.length + 1}. New Section`, body: '', visible: true },
      ],
    });
  };

  const removeSection = (idx: number) => {
    if (value.sections.length <= 1) return;
    onChange({ sections: value.sections.filter((_, i) => i !== idx) });
  };

  return (
    <div className="space-y-5">
      <SectionCard
        title="Page Header & SEO Settings"
        description={`Heading, update date, and SEO tags for /${pageKey}.`}
        isDark={isDark}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>Page Title</label>
            <input className={inputCls} value={value.title} onChange={e => onChange({ title: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Last Updated Subtitle</label>
            <input className={inputCls} value={value.lastUpdated} onChange={e => onChange({ lastUpdated: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>SEO Title</label>
            <input className={inputCls} value={value.seoTitle} onChange={e => onChange({ seoTitle: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>SEO Description</label>
            <input className={inputCls} value={value.seoDescription} onChange={e => onChange({ seoDescription: e.target.value })} />
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Policy Clauses & Ordering"
        description="Edit paragraphs, add bullet lines prefixed with •, reorder, or hide clauses."
        isDark={isDark}
        actions={
          <button
            type="button"
            onClick={addSection}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold"
          >
            <Plus size={14} /> Add Clause
          </button>
        }
      >
        <div className="space-y-4">
          {value.sections.map((sec, idx) => (
            <div
              key={sec.id}
              className={`rounded-xl border p-4 space-y-3 ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono opacity-60">Section #{idx + 1}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateOne(idx, { visible: !sec.visible })}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                      sec.visible
                        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                        : isDark ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-200 text-slate-600 border-slate-300'
                    }`}
                  >
                    {sec.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    {sec.visible ? 'Visible' : 'Hidden'}
                  </button>
                  <button type="button" onClick={() => moveSection(idx, -1)} disabled={idx === 0} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                    <ArrowUp size={13} />
                  </button>
                  <button type="button" onClick={() => moveSection(idx, 1)} disabled={idx === value.sections.length - 1} className="p-1.5 rounded-lg border border-slate-700/40 disabled:opacity-30">
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSection(idx)}
                    disabled={value.sections.length <= 1}
                    className="p-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10 disabled:opacity-30"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              <input
                className={inputCls}
                value={sec.title}
                onChange={e => updateOne(idx, { title: e.target.value })}
                placeholder="Section title"
              />
              <textarea
                rows={4}
                className={inputCls}
                value={sec.body}
                onChange={e => updateOne(idx, { body: e.target.value })}
                placeholder="Section body paragraphs (prefix bullet points with •)"
              />
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
