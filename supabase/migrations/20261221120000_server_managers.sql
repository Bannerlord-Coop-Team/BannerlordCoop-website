-- Server managers of Control Plane V2 (SCHEMA.md 3.2 there): who may manage which server, how an owner finds the account of
-- a friend, and how V2 hears about a removal. A removal is posted at once and again every minute until V2 has answered 200.
-- V2's address and the shared key come from Vault: control_plane_v2_events_url and control_plane_v2_events_key.
begin;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- The login role of V2. Its password is set outside the migrations.
do $block$
begin
    if not exists (select 1 from pg_roles where rolname = 'control_plane_service') then
        create role control_plane_service nologin;
    end if;
end;
$block$;

create table public.manager_permissions (
    manager_user_id uuid not null references auth.users (id) on delete cascade,
    server_guid uuid not null,
    granted_by_user_id uuid not null,
    granted_at timestamptz not null default now(),
    primary key (manager_user_id, server_guid)
);
alter table public.manager_permissions enable row level security;
revoke all on public.manager_permissions from anon, authenticated;
grant select on public.manager_permissions to authenticated, control_plane_service;
grant select, insert, delete on public.manager_permissions to service_role;
create policy own_rows on public.manager_permissions for select to authenticated using (manager_user_id = auth.uid());
create policy control_plane_read on public.manager_permissions for select to control_plane_service using (true);

create schema server_managers;

-- How often an owner looked for an account in the current hour.
create table server_managers.lookups (
    owner_user_id uuid primary key references auth.users (id) on delete cascade,
    window_started_at timestamptz not null,
    tries integer not null
);

-- Removals V2 has not acknowledged.
create table server_managers.revocations (
    event_id uuid primary key default gen_random_uuid(),
    manager_user_id uuid not null,
    server_guid uuid not null,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    request_id bigint
);

-- The managers of a server by the email their owner added them with.
create function public.list_server_managers(p_server_guid uuid)
returns table (manager_user_id uuid, email text) language sql stable security definer
set search_path = ''
as $function$
    select m.manager_user_id, u.email::text
    from public.manager_permissions m join auth.users u on u.id = m.manager_user_id
    where m.server_guid = p_server_guid order by m.granted_at;
$function$;

-- The confirmed account with an email, or null. Ten tries an hour, so that nobody can test a list of addresses.
create function public.find_manager_account(p_owner_user_id uuid, p_email text)
returns uuid language plpgsql security definer
set search_path = ''
as $function$
declare
    v_tries integer;
begin
    insert into server_managers.lookups as l values (p_owner_user_id, now(), 1)
        on conflict (owner_user_id) do update set
            tries = case when l.window_started_at > now() - interval '1 hour' then l.tries + 1 else 1 end,
            window_started_at = case when l.window_started_at > now() - interval '1 hour' then l.window_started_at else now() end
        returning tries into v_tries;
    if v_tries > 10 then raise exception 'too_many_tries'; end if;
    return (select id from auth.users
        where email = lower(btrim(p_email)) and email_confirmed_at is not null and deleted_at is null and not is_sso_user);
end;
$function$;

-- Posts every removal that is new or got no answer, and forgets those V2 acknowledged. After a day V2's own check has long
-- ended the manager's connection.
create function server_managers.send_revocations()
returns void language plpgsql security definer
set search_path = ''
as $function$
declare
    v_event record;
    v_body jsonb;
begin
    delete from server_managers.revocations r where r.created_at < now() - interval '1 day'
        or exists (select 1 from net._http_response a where a.id = r.request_id and a.status_code = 200);
    for v_event in select * from server_managers.revocations
        where sent_at is null or sent_at < now() - interval '50 seconds' for update skip locked
    loop
        v_body := jsonb_build_object('event_type', 'manager.revoked', 'external_event_id', v_event.event_id,
            'manager_user_id', v_event.manager_user_id, 'server_guid', v_event.server_guid);
        update server_managers.revocations set sent_at = now(), request_id = net.http_post(
            url := (select decrypted_secret from vault.decrypted_secrets where name = 'control_plane_v2_events_url'),
            body := v_body,
            headers := jsonb_build_object('Content-Type', 'application/json', 'X-BannerlordCoop-Signature', 'sha256=' || encode(extensions.hmac(
                v_body::text, (select decrypted_secret from vault.decrypted_secrets where name = 'control_plane_v2_events_key'), 'sha256'), 'hex')),
            timeout_milliseconds := 10000)
            where event_id = v_event.event_id;
    end loop;
end;
$function$;

-- Records a removal and sends it when the transaction commits. A failure to send never keeps the manager's access.
create function server_managers.manager_removed()
returns trigger language plpgsql security definer
set search_path = ''
as $function$
begin
    insert into server_managers.revocations (manager_user_id, server_guid) values (old.manager_user_id, old.server_guid);
    begin
        perform server_managers.send_revocations();
    exception when others then
        raise warning 'manager.revoked waits for the next minute: %', sqlstate;
    end;
    return null;
end;
$function$;
create trigger manager_removed after delete on public.manager_permissions
    for each row execute function server_managers.manager_removed();

revoke all on function public.list_server_managers(uuid), public.find_manager_account(uuid, text) from public, anon, authenticated;
grant execute on function public.list_server_managers(uuid), public.find_manager_account(uuid, text) to service_role;
revoke all on function server_managers.send_revocations(), server_managers.manager_removed() from public, anon, authenticated, service_role;

select cron.schedule('server-manager-revocations', '* * * * *', 'select server_managers.send_revocations()');

commit;
