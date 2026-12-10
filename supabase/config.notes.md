Migrations are applied in filename order. On dev they were applied with the Supabase MCP (same names).
After applying to a new project:
  select vault.create_secret('https://<ref>.supabase.co', 'csr_project_url');
  select vault.create_secret(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''), 'csr_cron_secret');
Then deploy functions daily-backup and ai-gateway with verify_jwt = false (both authenticate callers themselves).
