import React, { useEffect, useRef, useState } from 'react';
import { getPublicRuntimeConfig } from '../../lib/runtimeConfig';

interface TurnstileWidgetProps {
  onTokenChange: (token: string) => void;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  className?: string;
}

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, any>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

let turnstileScriptPromise: Promise<void> | null = null;

function ensureTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cf-turnstile="true"]') as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Turnstile script')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.cfTurnstile = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Turnstile script'));
    document.head.appendChild(script);
  });
  return turnstileScriptPromise;
}

export function TurnstileWidget({ onTokenChange, action = 'submit', theme = 'auto', className = '' }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [siteKey, setSiteKey] = useState<string>('');
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    getPublicRuntimeConfig().then(cfg => {
      if (!active) return;
      if (cfg.turnstileEnabled && cfg.turnstileSiteKey) {
        setSiteKey(cfg.turnstileSiteKey);
        setEnabled(true);
      } else {
        setEnabled(false);
        onTokenChange('');
      }
    });
    return () => {
      active = false;
    };
  }, [onTokenChange]);

  useEffect(() => {
    if (!enabled || !siteKey || !containerRef.current) return;
    let cancelled = false;

    ensureTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {}
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme,
          callback: (token: string) => onTokenChange(token || ''),
          'expired-callback': () => onTokenChange(''),
          'error-callback': () => onTokenChange(''),
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [enabled, siteKey, action, theme, onTokenChange]);

  if (!enabled || !siteKey) return null;

  return <div ref={containerRef} className={className} />;
}
