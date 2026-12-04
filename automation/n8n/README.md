# n8n Workflows — Amir Fast Food

Import all three JSON workflows from `automation/n8n/workflows/` in the n8n UI (`http://127.0.0.1:5678`):

1. `01_outbox_poller_and_whatsapp_alerts.json`
   - Polls Railway `GET /api/integrations/outbox/pending` every 30 seconds (`X-Outbox-Secret`).
   - Sends customer & admin WhatsApp notifications through **WAHA Core (`GOWS`)** (`POST http://waha:3000/api/sendText`).
   - Escalates `support.escalated`, `refund.requested`, and low-rating (`<= 2`) `feedback.submitted` events to **Chatwoot CE** (`http://chatwoot-web:3000/api/v1/accounts/$CHATWOOT_ACCOUNT_ID/...`) with `[Outbox:<eventId>]` deduplication so retries never create duplicate conversations or notes.
   - Only calls `POST /api/integrations/outbox/ack` (`status: 'dispatched'`) after delivery succeeds; failed WAHA or Chatwoot requests log errors and leave the event `pending` for retry.
2. `02_chatwoot_gemini_ai_bridge.json`
   - Listens on webhook path `/webhook/chatwoot-webhook`.
   - Ignores private internal notes and automated `[Outbox:...]` escalation messages, calls `POST $RAILWAY_BACKEND_URL/api/integrations/chatwoot-reply`, and posts Gemini replies back to Chatwoot CE.
3. `03_waha_whatsapp_bot.json`
   - Listens on webhook path `/webhook/waha-incoming` (auto-configured via `WHATSAPP_HOOK_URL` and `WHATSAPP_HOOK_EVENTS` on the `waha` container).
   - Normalizes **WAHA Core `GOWS`** (`whatsmeow`) payloads (`Info.IsFromMe`, `Info.PushName`, `@s.whatsapp.net` / `@lid` `Info.SenderAlt` resolution, group/broadcast/newsletter filtering).
   - Supports `#<orderCode>` live status lookup via `POST /api/integrations/order-lookup` and falls back to Gemini 3.1 via `POST /api/integrations/chatwoot-reply`.

## Runtime Environment Variables

All credentials are read from Docker container environment variables defined in `infra/local-stack/.env.docker`:

- `RAILWAY_BACKEND_URL` — Public HTTPS URL of your Railway Express backend (no trailing slash).
- `OUTBOX_SECRET` — Shared secret matching `OUTBOX_SECRET` on Railway.
- `WAHA_API_KEY` — API key matching `WAHA_API_KEY` on the `waha` service.
- `OWNER_WHATSAPP_JID` — Admin/Owner WhatsApp JID or number (e.g. `923014265785@c.us`) for admin WAHA alerts.
- `CHATWOOT_API_ACCESS_TOKEN` — Chatwoot agent/bot access token (from Chatwoot Profile Settings).
- `CHATWOOT_ACCOUNT_ID` — Chatwoot account ID (default `1`).
- `CHATWOOT_INBOX_ID` — Chatwoot API/Support Inbox ID (default `1`).
