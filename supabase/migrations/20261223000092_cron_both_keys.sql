-- Replaces 091's invoke_edge_function (run this one; 091 needn't be). During the move to the new
-- API keys the scheduler sends both: the new secret key ('secret_key' in Vault) in the apikey
-- header, and the legacy service_role key ('service_role_key') as the bearer token. So calls get
-- through whether the Edge Functions' gateway JWT check is on (it verifies the legacy token) or
-- off (the functions match the secret key). Once the legacy keys are off, delete the Vault
-- 'service_role_key' secret and only the apikey header is sent.
create or replace function invoke_edge_function(p_name text, p_body jsonb default '{}')
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_secret text;
  v_legacy text;
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json');
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'secret_key';
  select decrypted_secret into v_legacy from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or (v_secret is null and v_legacy is null) then
    raise notice 'invoke_edge_function(%): vault secrets project_url and secret_key (or service_role_key) not set', p_name;
    return;
  end if;
  if v_secret is not null then
    v_headers := v_headers || jsonb_build_object('apikey', v_secret);
  end if;
  if v_legacy is not null then
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_legacy);
  end if;
  perform net.http_post(
    url := v_url || '/functions/v1/' || p_name,
    headers := v_headers,
    body := p_body,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function invoke_edge_function(text, jsonb) from public, anon, authenticated;
