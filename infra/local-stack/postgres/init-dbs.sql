-- Initialize isolated databases for Chatwoot and n8n on local PostgreSQL instance
CREATE EXTENSION IF NOT EXISTS vector;

SELECT 'CREATE DATABASE n8n_db'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'n8n_db')\gexec

\c chatwoot_production
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
