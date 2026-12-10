import 'dotenv/config';
import path from 'node:path';
import dotenv from 'dotenv';

// In local dev when running inside backend/, also fall back cleanly to parent repo .env without overriding explicit env vars
if (!process.env.VITE_SUPABASE_URL && !process.env.SUPABASE_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '../.env'), override: false });
}

function clean(value: string | undefined): string {
  return String(value || '').trim();
}

export const env = {
  get nodeEnv(): string {
    return clean(process.env.NODE_ENV) || 'development';
  },
  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  },
  get port(): number {
    const parsed = Number(process.env.PORT);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 4000;
  },
  get supabaseUrl(): string {
    return (clean(process.env.SUPABASE_URL) || clean(process.env.VITE_SUPABASE_URL)).replace(/\/+$/, '');
  },
  get supabaseServiceRoleKey(): string {
    return clean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  },
  get adminPin(): string {
    return clean(process.env.ADMIN_PIN);
  },
  get adminSessionSecret(): string {
    return clean(process.env.ADMIN_SESSION_SECRET) || clean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  },
  get adminCookieSameSite(): 'lax' | 'none' {
    const raw = clean(process.env.ADMIN_COOKIE_SAME_SITE).toLowerCase();
    if (raw === 'lax' || raw === 'none') return raw;
    return this.isProduction ? 'none' : 'lax';
  },
  get allowedOrigins(): string[] {
    const configured = clean(process.env.FRONTEND_ORIGINS || process.env.ALLOWED_ORIGINS);
    const base = configured
      ? configured.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean)
      : [
          'https://amir-fast-food.vercel.app',
          'http://localhost:3000',
          'http://localhost:5173',
          'http://127.0.0.1:3000',
          'http://127.0.0.1:5173',
        ];
    return Array.from(new Set(base));
  },
  get vercelPreviewRegex(): RegExp | null {
    return clean(process.env.ALLOW_VERCEL_PREVIEWS) === 'true'
      ? /^https:\/\/amir-fast-food(?:-[a-z0-9-]+)?\.vercel\.app$/i
      : null;
  },
  get geminiApiKey(): string {
    return clean(process.env.GEMINI_API_KEY);
  },
  get geminiModel(): string {
    return clean(process.env.GEMINI_MODEL) || 'gemini-3.1-flash-lite';
  },
  get cloudinaryCloudName(): string {
    return clean(process.env.CLOUDINARY_CLOUD_NAME);
  },
  get cloudinaryApiKey(): string {
    return clean(process.env.CLOUDINARY_API_KEY);
  },
  get cloudinaryApiSecret(): string {
    return clean(process.env.CLOUDINARY_API_SECRET);
  },
  get gmailClientId(): string {
    return clean(process.env.GMAIL_CLIENT_ID);
  },
  get gmailClientSecret(): string {
    return clean(process.env.GMAIL_CLIENT_SECRET);
  },
  get gmailRefreshToken(): string {
    return clean(process.env.GMAIL_REFRESH_TOKEN);
  },
  get gmailUser(): string {
    return clean(process.env.GMAIL_USER) || 'amirfastfood0001@gmail.com';
  },
  get gmailSenderName(): string {
    return clean(process.env.GMAIL_SENDER_NAME) || 'Amir Fast Food';
  },
  get brevoApiKey(): string {
    return clean(process.env.BREVO_API_KEY);
  },
  get brevoSenderEmail(): string {
    return clean(process.env.BREVO_SENDER_EMAIL) || this.gmailUser;
  },
  get brevoSenderName(): string {
    return clean(process.env.BREVO_SENDER_NAME) || this.gmailSenderName;
  },
  get turnstileSiteKey(): string {
    return clean(process.env.CLOUDFLARE_TURNSTILE_SITE_KEY || process.env.VITE_TURNSTILE_SITE_KEY);
  },
  get turnstileSecretKey(): string {
    return clean(process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY);
  },
  get vapidPublicKey(): string {
    return clean(process.env.VAPID_PUBLIC_KEY || process.env.PUBLIC_VAPID_KEY);
  },
  get vapidPrivateKey(): string {
    return clean(process.env.VAPID_PRIVATE_KEY || process.env.PRIVATE_VAPID_KEY);
  },
  get vapidSubject(): string {
    return clean(process.env.VAPID_SUBJECT) || (clean(process.env.SHOP_EMAIL) ? `mailto:${clean(process.env.SHOP_EMAIL)}` : 'https://amir-fast-food.vercel.app');
  },
  get n8nWebhookUrl(): string {
    return clean(process.env.N8N_WEBHOOK_URL);
  },
  get n8nWebhookSecret(): string {
    return clean(process.env.N8N_WEBHOOK_SECRET);
  },
  get outboxSecret(): string {
    return clean(process.env.OUTBOX_SECRET) || clean(process.env.N8N_WEBHOOK_SECRET);
  },
  get chatwootWebhookSecret(): string {
    return clean(process.env.CHATWOOT_WEBHOOK_SECRET) || this.outboxSecret;
  },
  get chatwootBaseUrl(): string {
    return clean(process.env.CHATWOOT_PUBLIC_URL || process.env.CHATWOOT_BASE_URL).replace(/\/+$/, '');
  },
  get chatwootApiBaseUrl(): string {
    return clean(
      process.env.CHATWOOT_API_BASE_URL || process.env.CHATWOOT_PUBLIC_URL || process.env.CHATWOOT_BASE_URL
    ).replace(/\/+$/, '');
  },
  get chatwootApiAccessToken(): string {
    return clean(process.env.CHATWOOT_API_ACCESS_TOKEN);
  },
  get chatwootAccountId(): string {
    return clean(process.env.CHATWOOT_ACCOUNT_ID) || '1';
  },
  get chatwootInboxId(): number {
    const parsed = Number.parseInt(clean(process.env.CHATWOOT_INBOX_ID) || '1', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  },
  get chatwootWebsiteToken(): string {
    return clean(process.env.CHATWOOT_WEBSITE_TOKEN);
  },
};

export function isChatwootApiConfigured(): boolean {
  const token = env.chatwootApiAccessToken;
  return Boolean(
    env.chatwootApiBaseUrl &&
      token &&
      !token.includes('CHANGE_ME') &&
      !token.includes('PASTE_') &&
      !token.includes('YOUR_')
  );
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret);
}

export function isGmailRestConfigured(): boolean {
  return Boolean(env.gmailClientId && env.gmailClientSecret && env.gmailRefreshToken && env.gmailUser);
}

export function isBrevoConfigured(): boolean {
  return Boolean(env.brevoApiKey && env.brevoSenderEmail);
}

export function isTurnstileConfigured(): boolean {
  return Boolean(env.turnstileSecretKey);
}

export function getPublicRuntimeConfig() {
  return {
    turnstileEnabled: Boolean(env.turnstileSiteKey && env.turnstileSecretKey),
    turnstileSiteKey: env.turnstileSecretKey ? env.turnstileSiteKey : '',
    cloudinaryEnabled: isCloudinaryConfigured(),
    cloudinaryCloudName: isCloudinaryConfigured() ? env.cloudinaryCloudName : '',
    chatwootEnabled: Boolean(env.chatwootBaseUrl && env.chatwootWebsiteToken),
    chatwootBaseUrl: env.chatwootBaseUrl && env.chatwootWebsiteToken ? env.chatwootBaseUrl : '',
    chatwootWebsiteToken: env.chatwootBaseUrl && env.chatwootWebsiteToken ? env.chatwootWebsiteToken : '',
    customerSupportAvailable: isChatwootApiConfigured(),
    vapidPublicKey: env.vapidPublicKey,
  };
}
