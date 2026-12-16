begin;

create or replace function public.admin_region_request_discord(p_principals text[], p_include_confirmed_email boolean)
returns table (principal text, discord_user_id text, username text, display_name text, website_email text, confirmed_website_email text)
language sql stable security definer
set search_path = ''
as $$
    select requested.principal, profile.discord_user_id, profile.username, profile.display_name, profile.website_email,
        case when p_include_confirmed_email then control_plane.confirmed_region_request_address(requested.principal) end
    from (select distinct unnest(p_principals) as principal where cardinality(p_principals) <= 1000) requested
    left join public.admin_region_request_discord(p_principals) profile using (principal)
    where profile.principal is not null or requested.principal ~ '^[1-9][0-9]{16,19}$';
$$;

revoke all on function public.admin_region_request_discord(text[], boolean) from public, anon, authenticated;
grant execute on function public.admin_region_request_discord(text[], boolean) to service_role;

commit;
