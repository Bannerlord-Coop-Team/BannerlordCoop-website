begin;

create function public.admin_region_request_discord(p_principals text[])
returns table (principal text, discord_user_id text, username text, display_name text)
language sql stable security definer
set search_path = ''
as $$
    select requested.principal, linked.provider_id,
        coalesce(nullif(btrim(linked.identity_data->>'preferred_username'), ''),
                 nullif(btrim(linked.identity_data->>'user_name'), ''),
                 nullif(btrim(linked.identity_data->>'username'), ''),
                 nullif(btrim(linked.identity_data->>'full_name'), ''),
                 nullif(btrim(linked.identity_data->>'name'), '')),
        nullif(btrim(linked.identity_data->>'global_name'), '')
    from (select distinct unnest(p_principals) as principal where cardinality(p_principals) <= 1000) requested
    join lateral (
        select i.provider_id, i.identity_data, count(*) over () as matches
        from auth.identities i
        join auth.users u on u.id = i.user_id and u.deleted_at is null
        where i.provider = 'discord' and i.provider_id ~ '^[1-9][0-9]{16,19}$'
          and (i.provider_id = requested.principal or i.user_id = case
              when requested.principal ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then requested.principal::uuid end)
    ) linked on linked.matches = 1;
$$;

revoke all on function public.admin_region_request_discord(text[]) from public, anon, authenticated;
grant execute on function public.admin_region_request_discord(text[]) to service_role;

commit;
