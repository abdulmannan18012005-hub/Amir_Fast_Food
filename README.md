# Amir Fast Food

A decoupled, zero-cost-tier food ordering & kitchen operations platform for Amir Fast Food in Kakazai, Lahore, Pakistan.

## Tech Stack
- **Frontend**: React 19 + TanStack Router SPA + Tailwind CSS v3 + bundled `photos/` WebP library, hosted on **Vercel** (`dist/`)
- **Backend**: Standalone Node.js + Express REST API (`backend/`), hosted on **Railway Free**
- **Database & Realtime**: **Supabase PostgreSQL** (RLS, Atomic RPCs, Outbox, Realtime)
- **AI Chatbot**: **Google Gemini 3.1 Flash-Lite** (`gemini-3.1-flash-lite` via `@google/genai`) powering AmirBot & Chatwoot/WAHA support replies
- **Media Storage**: **Cloudinary Free** (signed direct uploads + private `authenticated` refund proofs) with Supabase Storage fallback
- **Email**: **Gmail REST API** (OAuth2 `gmail.send`) with conditional **Brevo HTTPS** fallback
- **Bot Protection & Edge**: Native server-side anti-bot middleware (honeypot + strict Origin/Referer allowlist + Supabase distributed IP rate limiting) + Caddy HTTPS reverse proxy
- **Ops Automation Stack**: Docker Compose (`infra/aws-prod/` for AWS EC2 x86-64, `infra/oracle-prod/` for ARM64 reference, and `infra/local-stack/` for local dev) running **Chatwoot CE**, **n8n CE**, and **WAHA Core**

## Local Development

```powershell
# 1. Start Express Backend (http://localhost:4000)
cd backend
npm install
npm run dev

# 2. In a second terminal, start Frontend SPA (http://localhost:3000)
npm install
npm run dev
```

See [docs/INFRASTRUCTURE_SETUP.md](docs/INFRASTRUCTURE_SETUP.md) for Railway Free deployment, Cloudinary migration, Gmail OAuth2 token generation, and local Docker setup.
