-- Move pg_net's extension registration out of public.
-- pg_net is non-relocatable; PostgreSQL requires dropping and recreating it.
-- Before applying, production was verified to have 0 queued requests, 0 stored
-- responses, and no application functions or triggers depending on net.http_*.

CREATE SCHEMA IF NOT EXISTS extensions;
DROP EXTENSION IF EXISTS pg_net;
CREATE EXTENSION pg_net WITH SCHEMA extensions;
