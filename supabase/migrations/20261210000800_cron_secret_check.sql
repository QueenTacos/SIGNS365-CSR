-- The daily-backup function verifies the scheduler's secret against Vault, so the secret never
-- needs to be copied anywhere (it is generated inside the database).
create or replace function public.verify_cron_secret(p_secret text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets where name = 'csr_cron_secret';
  return v is not null and p_secret is not null and length(p_secret) = length(v) and p_secret = v;
end $$;
revoke all on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;
