# Environment Variables Reference

Variables are strictly separated between **Vercel (Public Frontend SPA)** and **Railway Free (Private Express Backend)**.
Never copy server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `ADMIN_PIN`, `ADMIN_SESSION_SECRET`, `GMAIL_*`, `CLOUDINARY_API_SECRET`, `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `PRIVATE_VAPID_KEY`, `OUTBOX_SECRET`) into Vercel or any `VITE_` variable.

## 1. Vercel (Frontend SPA)

```env
VITE_API_BASE_URL=https://YOUR_RAILWAY_BACKEND.up.railway.app
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=ey...
VITE_TURNSTILE_SITE_KEY=
VITE_CLOUDINARY_CLOUD_NAME=
VITE_CHATWOOT_BASE_URL=
VITE_CHATWOOT_WEBSITE_TOKEN=
```

## 2. Railway Free (Express Backend)

```env
PORT=4000
NODE_ENV=production
FRONTEND_ORIGINS=https://amir-fast-food.vercel.app
ADMIN_COOKIE_SAME_SITE=none

# Supabase
SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
SUPABASE_SERVICE_ROLE_KEY=ey...

# Admin Auth
ADMIN_PIN=CHANGE_TO_STRONG_PASSPHRASE
ADMIN_SESSION_SECRET=GENERATE_64_HEX_CHARS

# AI (Gemini 3.1 Flash-Lite)
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.1-flash-lite

# Media (Cloudinary Free)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Email Primary: Gmail REST API OAuth2 (gmail.send scope)
GMAIL_USER=amirfastfood0001@gmail.com
GMAIL_SENDER_NAME=Amir Fast Food
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
GMAIL_REFRESH_TOKEN=

# Email Fallback: Brevo Free Transactional HTTPS API (optional)
BREVO_API_KEY=
BREVO_SENDER_EMAIL=amirfastfood0001@gmail.com
BREVO_SENDER_NAME=Amir Fast Food

# Security: Cloudflare Turnstile
CLOUDFLARE_TURNSTILE_SITE_KEY=
CLOUDFLARE_TURNSTILE_SECRET_KEY=

# Web Push VAPID
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:amirfastfood0001@gmail.com

# Local Automation Bridge (Outbox / n8n / Chatwoot)
OUTBOX_SECRET=GENERATE_64_HEX_CHARS
CHATWOOT_WEBHOOK_SECRET=
CHATWOOT_PUBLIC_URL=
CHATWOOT_WEBSITE_TOKEN=
```
