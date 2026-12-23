-- Supabase's new API keys: the scheduled jobs call the Edge Functions with the project's secret
-- key (sb_secret_…), sent in the apikey header as Supabase's guide says, once it's in Vault as
-- 'secret_key'. Until then they keep sending the legacy service_role key ('service_role_key') as
-- the bearer token, so nothing breaks in between. The functions accept either (isServiceCaller).
create or replace function invoke_edge_function(p_name text, p_body jsonb default '{}')
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_secret text;
  v_legacy text;
  v_headers jsonb;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'secret_key';
  select decrypted_secret into v_legacy from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or (v_secret is null and v_legacy is null) then
    raise notice 'invoke_edge_function(%): vault secrets project_url and secret_key (or service_role_key) not set', p_name;
    return;
  end if;
  v_headers := case
    when v_secret is not null then jsonb_build_object('Content-Type', 'application/json', 'apikey', v_secret)
    else jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_legacy)
  end;
  perform net.http_post(
    url := v_url || '/functions/v1/' || p_name,
    headers := v_headers,
    body := p_body,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function invoke_edge_function(text, jsonb) from public, anon, authenticated;
