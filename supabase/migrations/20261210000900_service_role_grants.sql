-- New Supabase projects no longer grant table access to service_role automatically.
-- Edge Functions (server-side only) need: read everything for backups/AI lookups, and write backup_runs.
grant usage on schema public to service_role;
grant select on all tables in schema public to service_role;
grant insert, update on public.backup_runs to service_role;
alter default privileges in schema public grant select on tables to service_role;
