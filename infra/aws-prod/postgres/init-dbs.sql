-- Initialize isolated databases, extensions, and WAHA deduplication schema on AWS EC2 PostgreSQL 16
-- NOTE: Supabase PostgreSQL remains 100% separate for main website/backend tables.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

SELECT 'CREATE DATABASE n8n_db'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'n8n_db')\gexec

\c chatwoot_production
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Preserve atomic WAHA WhatsApp message-ID deduplication schema outside n8n's public schema
-- (also backed up and restored automatically via pg_dump -Fc n8n_db).
\c n8n_db
CREATE SCHEMA IF NOT EXISTS amir_runtime;
CREATE TABLE IF NOT EXISTS amir_runtime.waha_message_dedup (
  message_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_waha_message_dedup_created_at
  ON amir_runtime.waha_message_dedup (created_at);
