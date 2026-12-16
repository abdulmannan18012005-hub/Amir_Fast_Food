# Amir Fast Food — Free-Tier Infrastructure Setup Guide

All services below use **$0 free plans with zero credit card upgrades**.

---

## 1. Apply Supabase Outbox Migration

1. Open your Supabase project -> **SQL Editor**.
2. Paste and run [`docs/sql/20261203_07_integration_outbox.sql`](sql/20261203_07_integration_outbox.sql).
3. Verify `public.integration_events` exists and RLS is enabled with no public/anon policies.

---

## 2. Deploy Backend to Railway Free (`$0` Plan — Do NOT Add Payment Card)

1. Create a Railway account and connect your GitHub repository.
2. Create a **Single Service** from the repo and set **Root Directory** to `backend`.
   - `backend/railway.json` and `backend/Dockerfile` automatically configure build (`npm run build`), start (`node dist/server.js`), healthcheck (`/health`), and 384 MB V8 memory cap for Railway's 0.5 GB container limit.
3. Add **Railway Variables** (from `docs/ENV.md`):
   - `PORT=4000`, `NODE_ENV=production`
   - `FRONTEND_ORIGINS=https://amir-fast-food.vercel.app`
   - `ADMIN_COOKIE_SAME_SITE=none`
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
   - `ADMIN_PIN`, `ADMIN_SESSION_SECRET` (64 random hex chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.1-flash-lite`
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
   - `GMAIL_USER`, `GMAIL_SENDER_NAME`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
   - `OUTBOX_SECRET` (64 random hex chars matching `infra/oracle-prod/.env.oracle`)
   - `CHATWOOT_API_BASE_URL=https://<ORACLE_RESERVED_PUBLIC_IP>`, `CHATWOOT_API_ACCESS_TOKEN`, `CHATWOOT_ACCOUNT_ID=1`, `CHATWOOT_INBOX_ID=2`
4. Generate a Railway public domain (`https://<service>.up.railway.app`) and verify `GET /health` returns `{ ok: true }`.

---

## 3. Configure Vercel Frontend SPA

1. Keep Vercel on the **Hobby ($0) plan** deploying static files (`dist/`). No Vercel Serverless Functions are required anymore.
2. In **Vercel -> Project Settings -> Environment Variables**, add ONLY public `VITE_` variables:
   - `VITE_API_BASE_URL=https://<your-railway-domain>.up.railway.app`
   - `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` (used for live order Realtime tracking subscriptions)
   - Optional: `VITE_CLOUDINARY_CLOUD_NAME`
3. Trigger a Vercel redeploy so `dist/` embeds `VITE_API_BASE_URL`.

---

## 4. Configure Cloudinary Free Media Storage

1. Create a free Cloudinary account (no card required). Copy Cloud Name, API Key, and API Secret to `.env` & Railway.
2. Preview & run media migration once locally:
   ```powershell
   node scripts/migrate-media-to-cloudinary.mjs
   node scripts/migrate-media-to-cloudinary.mjs --apply
   ```
3. Same-origin PWA icons (`/icons/*`, `/favicon.ico`) remain served directly from Vercel `/public` for offline PWA install compatibility.
4. Customer cancellation/refund proofs use `type: "authenticated"` in Cloudinary so proofs are private and viewable only via time-limited signed URLs generated for authenticated admins.

---

## 5. Configure Gmail REST API OAuth2 (`gmail.send` Scope)

Railway blocks outbound SMTP ports (465/587), so emails use HTTPS `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`.

1. In Google Cloud Console, enable **Gmail API**.
2. Configure OAuth Consent Screen -> Add scope `https://www.googleapis.com/auth/gmail.send`.
   - **IMPORTANT:** If your Google OAuth app remains in **Testing** status, Google expires refresh tokens after **7 days**. Publish to **In Production** (external app; click Advanced -> Proceed once during personal owner authorization if unverified) or add **Brevo Free** (`BREVO_API_KEY`) as automatic HTTPS fallback.
3. Create OAuth 2.0 Client ID (Desktop or Web) with authorized redirect URI: `http://127.0.0.1:4289/oauth2callback`.
4. Add `GMAIL_CLIENT_ID` & `GMAIL_CLIENT_SECRET` to root `.env`, then run:
   ```powershell
   node scripts/setup-gmail-oauth.mjs
   ```
5. Save the printed `GMAIL_REFRESH_TOKEN` in `.env` and Railway Variables.

---

## 6. Local Docker Ops Stack (Chatwoot CE, n8n, WAHA Core GOWS)

Install **Docker Desktop for Windows** (WSL 2 backend) for local development, then run from `infra/local-stack`:

```powershell
Copy-Item .env.docker.example .env.docker
# Edit .env.docker with strong local passwords + RAILWAY_BACKEND_URL + OUTBOX_SECRET + CHATWOOT_API_ACCESS_TOKEN
.\scripts\start-stack.ps1
```

- **Chatwoot CE:** `http://127.0.0.1:3005` — create an Inbox (set `CHATWOOT_INBOX_ID` and `CHATWOOT_ACCOUNT_ID` in `.env.docker`), copy your Profile Access Token into `CHATWOOT_API_ACCESS_TOKEN`, copy `CHATWOOT_WEBSITE_TOKEN` if using the web widget, and add an Agent Bot webhook pointing to `http://n8n:5678/webhook/chatwoot-webhook`.
- **n8n CE:** `http://127.0.0.1:5678` — import workflows from `automation/n8n/workflows/`, activate them, and verify `$env` variables in `.env.docker` (`RAILWAY_BACKEND_URL`, `OUTBOX_SECRET`, `WAHA_API_KEY`, `CHATWOOT_API_ACCESS_TOKEN`, `CHATWOOT_INBOX_ID`).
- **WAHA Core (`GOWS`):** `http://127.0.0.1:3008` — runs `devlikeapro/waha:gows-2026.11.1` with `WHATSAPP_DEFAULT_ENGINE=GOWS` (Go `whatsmeow`, Linux AMD64, persistent `amir_waha_sessions` volume, and auto-configured incoming webhook `http://n8n:5678/webhook/waha-incoming`). Open the WAHA Dashboard (`http://127.0.0.1:3008/dashboard`) or request `GET http://127.0.0.1:3008/api/default/auth/qr` with `X-Api-Key` to scan the QR code once and link WhatsApp.
- **Production Hosting (Oracle Cloud Always Free ARM64):** See [`infra/oracle-prod/DEPLOYMENT_GUIDE.md`](../infra/oracle-prod/DEPLOYMENT_GUIDE.md) for permanent 24/7 deployment with direct Reserved Public IPv4 + Let's Encrypt IP-address HTTPS via Caddy + `acme.sh` (no domain or tunnel required).

---

## 7. Security Safeguards

- **Never** expose `postgres`, `redis`, `n8n` editor (`5678`), or `waha` dashboard (`3008`) publicly — bind them strictly to `127.0.0.1` (SSH tunnel for admin access only) and expose ONLY Chatwoot over Caddy HTTPS (`443`).
- **Native Anti-Bot Protection:** All public mutating routes (`/api/orders`, `/api/chat`, `/api/feedback`, `/api/cancellation/*`, `/api/admin/auth/login`) are protected by server-side honeypot checks, strict Origin/Referer allowlist enforcement, and distributed Supabase IP rate limiting.
