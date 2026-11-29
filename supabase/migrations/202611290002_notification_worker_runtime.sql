-- Issue #43: prepare the hosted database runtime for a consent-aware delivery worker.
-- This installs only the infrastructure primitives. No worker is scheduled until
-- verified-contact delivery, provider credentials, and a secure invocation path exist.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Supabase's Cron module requires explicit grants for the postgres role.
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
