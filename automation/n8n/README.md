# n8n Community Edition Workflows (Secret-Free Templates)

Import these three workflow files inside n8n (`http://127.0.0.1:5678`) after starting the local Docker stack (`infra/local-stack/scripts/start-stack.ps1`).
No API keys, passwords, or tokens are embedded inside these JSON files — they read runtime environment variables configured in `infra/local-stack/.env.docker`:

- `RAILWAY_BACKEND_URL`
- `OUTBOX_SECRET`
- `CHATWOOT_API_ACCESS_TOKEN` & `CHATWOOT_ACCOUNT_ID`
- `WAHA_API_KEY` & `OWNER_WHATSAPP_JID`

## Workflows
1. `01_outbox_poller_and_whatsapp_alerts.json`: Polls `GET /api/integrations/outbox/pending` every 30s so missed order/refund/escalation events catch up reliably whenever your laptop comes online, dispatches alerts via WAHA Core, and acknowledges events via `POST /api/integrations/outbox/ack`.
2. `02_chatwoot_gemini_ai_bridge.json`: Configure Chatwoot Agent Bot webhook URL to `http://n8n:5678/webhook/chatwoot-webhook` to generate Gemini 3.1 Flash-Lite support answers.
3. `03_waha_whatsapp_bot.json`: Configure WAHA Core session webhook (`http://n8n:5678/webhook/waha-incoming`) to answer WhatsApp customer inquiries using live menu & store hours.
