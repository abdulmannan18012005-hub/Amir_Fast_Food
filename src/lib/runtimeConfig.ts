import { apiRequest } from './apiClient';

export interface PublicRuntimeConfig {
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  cloudinaryEnabled: boolean;
  cloudinaryCloudName: string;
  chatwootEnabled: boolean;
  chatwootBaseUrl: string;
  chatwootWebsiteToken: string;
  vapidPublicKey: string;
}

const DEFAULT_RUNTIME_CONFIG: PublicRuntimeConfig = {
  turnstileEnabled: false,
  turnstileSiteKey:
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_TURNSTILE_SITE_KEY
      ? String((import.meta as any).env.VITE_TURNSTILE_SITE_KEY).trim()
      : '',
  cloudinaryEnabled: false,
  cloudinaryCloudName:
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CLOUDINARY_CLOUD_NAME
      ? String((import.meta as any).env.VITE_CLOUDINARY_CLOUD_NAME).trim()
      : '',
  chatwootEnabled: false,
  chatwootBaseUrl:
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CHATWOOT_BASE_URL
      ? String((import.meta as any).env.VITE_CHATWOOT_BASE_URL).trim()
      : '',
  chatwootWebsiteToken:
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CHATWOOT_WEBSITE_TOKEN
      ? String((import.meta as any).env.VITE_CHATWOOT_WEBSITE_TOKEN).trim()
      : '',
  vapidPublicKey: '',
};

let _cachedConfig: PublicRuntimeConfig | null = null;
let _inFlight: Promise<PublicRuntimeConfig> | null = null;

export async function getPublicRuntimeConfig(): Promise<PublicRuntimeConfig> {
  if (_cachedConfig) return _cachedConfig;
  if (_inFlight) return _inFlight;

  _inFlight = apiRequest<PublicRuntimeConfig>('/api/config/public')
    .then(cfg => {
      _cachedConfig = {
        ...DEFAULT_RUNTIME_CONFIG,
        ...cfg,
        turnstileSiteKey: cfg?.turnstileSiteKey || DEFAULT_RUNTIME_CONFIG.turnstileSiteKey,
        cloudinaryCloudName: cfg?.cloudinaryCloudName || DEFAULT_RUNTIME_CONFIG.cloudinaryCloudName,
        chatwootBaseUrl: cfg?.chatwootBaseUrl || DEFAULT_RUNTIME_CONFIG.chatwootBaseUrl,
        chatwootWebsiteToken: cfg?.chatwootWebsiteToken || DEFAULT_RUNTIME_CONFIG.chatwootWebsiteToken,
      };
      return _cachedConfig;
    })
    .catch(() => DEFAULT_RUNTIME_CONFIG)
    .finally(() => {
      _inFlight = null;
    });

  return _inFlight;
}
