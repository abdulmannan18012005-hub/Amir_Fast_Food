import { useEffect } from 'react';
import { getPublicRuntimeConfig } from '../../lib/runtimeConfig';

declare global {
  interface Window {
    chatwootSettings?: Record<string, any>;
    chatwootSDK?: {
      run: (opts: { websiteToken: string; baseUrl: string }) => void;
    };
  }
}

export function ChatwootWidget({ hidden = false }: { hidden?: boolean }) {
  useEffect(() => {
    if (hidden || typeof window === 'undefined') return;
    let mounted = true;

    getPublicRuntimeConfig().then(cfg => {
      if (!mounted || !cfg.chatwootEnabled || !cfg.chatwootBaseUrl || !cfg.chatwootWebsiteToken) {
        return;
      }

      if (document.querySelector('script[data-chatwoot-sdk="true"]')) {
        return;
      }

      // Position bottom-left so it complements and never overlaps AmirBot/Cart controls on bottom-right
      window.chatwootSettings = {
        position: 'left',
        type: 'standard',
        launcherTitle: 'Live Support',
      };

      const script = document.createElement('script');
      script.src = `${cfg.chatwootBaseUrl}/packs/js/sdk.js`;
      script.defer = true;
      script.async = true;
      script.dataset.chatwootSdk = 'true';
      script.onload = () => {
        if (window.chatwootSDK) {
          window.chatwootSDK.run({
            websiteToken: cfg.chatwootWebsiteToken,
            baseUrl: cfg.chatwootBaseUrl,
          });
        }
      };
      document.body.appendChild(script);
    });

    return () => {
      mounted = false;
    };
  }, [hidden]);

  return null;
}
