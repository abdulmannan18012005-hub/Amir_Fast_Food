# System Architecture — Amir Fast Food

## 1. Decoupled Production Flow
- **Vercel Static SPA (`src/`, built to `dist/`)** renders storefront, cart, checkout, tracking, AmirBot drawer, and Admin KDS pages, sending API requests via `VITE_API_BASE_URL` with credentials included.
- **Railway Free Express Server (`backend/`)** validates native anti-bot checks (honeypot, strict Origin/Referer allowlist, distributed IP rate limits), Admin sessions (`HttpOnly` signed cookies + `admin_sessions` DB), device quotas, pricing, Shop Operating Hours (`Asia/Karachi`), Cloudinary upload signatures, Gmail REST API emails, and writes durable events into Supabase (`integration_events` outbox).
- **Supabase PostgreSQL** owns atomic order placement (`process_order_v3` / `v2`), duplicate TID enforcement, menu/layout storage, RLS policies, Realtime order status streams, and `integration_events`.
- **Local Docker Stack (`infra/local-stack/`)** polls `GET /api/integrations/outbox/pending` via n8n to dispatch WAHA WhatsApp notifications & Chatwoot inbox updates cleanly without making customer orders depend on the laptop being powered on.

## 2. Repository Structure
```
├── backend/                     # Standalone Express TypeScript API (Railway Free)
│   ├── src/config/env.ts        # Server environment & capability flags
│   ├── src/middleware/          # CORS, Helmet, CSRF Origin check, Admin Auth, Native Anti-Bot
│   ├── src/routes/              # Public, Admin, and Integration outbox/Chatwoot routes
│   ├── src/services/            # Orders, Menu, Layout, Cloudinary, Gmail REST, Gemini 3.1, Outbox
│   ├── Dockerfile               # Lightweight production container (384 MB V8 heap cap)
│   └── railway.json             # Railway Dockerfile & /health check config
├── src/                         # React 19 + TanStack Router SPA (Vercel Static)
│   ├── lib/apiClient.ts         # Cross-origin fetch client + direct Cloudinary uploader
│   ├── lib/backendApi.ts        # Typed API endpoints targeting VITE_API_BASE_URL
│   ├── lib/photoCatalog.ts      # Local WebP storefront photo catalog + Cloudinary-safe resolver
│   ├── components/              # AmirBotDrawer, PinGate, CustomerSupportDrawer, Admin UI
│   └── routes/                  # Storefront & Admin pages
├── photos/                      # 60 optimized WebP storefront photographs + photo-manifest.json
├── docs/sql/                    # PostgreSQL migrations (including 20261203_07_integration_outbox.sql)
├── infra/                       # Self-hosted Docker Compose stacks (local-stack/, aws-prod/, oracle-prod/)
├── automation/n8n/workflows/    # Secret-free exportable n8n workflow templates
└── scripts/                     # OAuth2 Gmail helper, Cloudinary media migrator, test & backup scripts
```
