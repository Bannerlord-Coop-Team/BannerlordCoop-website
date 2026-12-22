begin;

-- Lets an administrator connect an agent by signing in (OAuth 2.1) instead of copying a key (docs/agent-access.md).
-- A connected agent is a `website_agents` row without a key of its own, so its scopes, spend limit, audit and revocation stay the same.
alter table public.website_agents alter column key_sha256 drop not null;
-- Revoked without an administrator means SQL revoked it because a spent code or refresh token came back.
-- `website_agents_check1` is the unnamed check that `revoked_by` and `revoked_at` are set together.
alter table public.website_agents drop constraint website_agents_check1;
alter table public.website_agents add constraint website_agents_revoked_check check (revoked_by is null or revoked_at is not null);

-- The one sign-in that created an agent, with its single-use authorization code (hash only).
create table public.website_agent_connections (
    agent_id uuid primary key references public.website_agents(id),
    client_id text not null check (char_length(client_id) <= 2048),
    redirect_uri text not null check (char_length(redirect_uri) <= 2048),
    code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
    code_sha256 text not null unique check (code_sha256 ~ '^[0-9a-f]{64}$'),
    code_expires_at timestamptz not null default clock_timestamp() + interval '1 minute',
    code_used_at timestamptz
);

-- Token pairs (hashes only). A refreshed pair is kept, so its refresh token is recognized if it comes back.
create table public.website_agent_tokens (
    refresh_sha256 text primary key check (refresh_sha256 ~ '^[0-9a-f]{64}$'),
    access_sha256 text not null unique check (access_sha256 ~ '^[0-9a-f]{64}$'),
    agent_id uuid not null references public.website_agents(id),
    access_expires_at timestamptz not null,
    refreshed_at timestamptz
);

alter table public.website_agent_connections enable row level security;
alter table public.website_agent_tokens enable row level security;
revoke all on public.website_agent_connections, public.website_agent_tokens from public, anon, authenticated, service_role;

-- Whether an agent works: only an `active` one authenticates and acts. An approval its client never picked up is as good as expired.
create or replace function public.website_agent_status(p_agent public.website_agents) returns text language sql stable security definer set search_path = '' as $$
    select case
        when p_agent.revoked_at is not null then 'revoked'
        when p_agent.expires_at <= clock_timestamp() then 'expired'
        when exists(select 1 from public.website_agent_connections
            where agent_id = p_agent.id and code_used_at is null and code_expires_at <= clock_timestamp()) then 'expired'
        when not public.website_agent_is_admin(p_agent.created_by) then 'issuer_not_admin'
        else 'active'
    end;
$$;

-- Records an administrator's approval: a new agent and the code its client exchanges. `website_agent_create` refuses anyone else.
create function public.website_agent_connect(p_admin_id uuid, p_session_id uuid, p_name text, p_scopes text[], p_expires_in_days integer,
    p_spend_limit_microcents bigint, p_client_id text, p_redirect_uri text, p_code_challenge text, p_code_sha256 text)
returns void language plpgsql security definer set search_path = '' as $$
declare new_agent_id uuid := public.website_agent_create(p_admin_id, p_session_id, p_name, p_scopes,
    p_key_sha256 => null, p_expires_in_days => p_expires_in_days, p_spend_limit_microcents => p_spend_limit_microcents);
begin
    insert into public.website_agent_connections(agent_id, client_id, redirect_uri, code_challenge, code_sha256)
        values(new_agent_id, p_client_id, p_redirect_uri, p_code_challenge, p_code_sha256);
end;
$$;

-- Stores a new token pair and returns what the client is told. Access lasts an hour, and never longer than the agent.
create function public.website_agent_issue_tokens(p_agent public.website_agents, p_access_sha256 text, p_refresh_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare expiry timestamptz := least(clock_timestamp() + interval '1 hour', p_agent.expires_at);
begin
    insert into public.website_agent_tokens(refresh_sha256, access_sha256, agent_id, access_expires_at)
        values(p_refresh_sha256, p_access_sha256, p_agent.id, expiry);
    return jsonb_build_object('scopes', p_agent.scopes, 'expiresInSeconds', floor(extract(epoch from expiry - clock_timestamp())));
end;
$$;

-- Revokes an agent whose single-use secret was used twice: one of the two users stole it. The Postgres logs say so once.
create function public.website_agent_revoke_reused(p_agent_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
    update public.website_agents set revoked_at = clock_timestamp() where id = p_agent_id and revoked_at is null;
    if found then raise warning 'website agent % revoked: a used code or refresh token came back', p_agent_id; end if;
end;
$$;

-- Exchanges a code once for the first token pair; null when it is unknown, expired, used, or not this client's.
create function public.website_agent_exchange_code(p_code_sha256 text, p_client_id text, p_redirect_uri text, p_code_challenge text,
    p_access_sha256 text, p_refresh_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.website_agent_connections; a public.website_agents;
begin
    select * into c from public.website_agent_connections where code_sha256 = p_code_sha256 for update;
    if c.agent_id is null then return null; end if;
    if c.code_used_at is not null then
        perform public.website_agent_revoke_reused(c.agent_id);
        return null;
    end if;
    select * into a from public.website_agents where id = c.agent_id;
    -- An expired code makes its agent inactive.
    if c.client_id <> p_client_id or c.redirect_uri <> p_redirect_uri or c.code_challenge <> p_code_challenge
        or public.website_agent_status(a) <> 'active' then return null; end if;
    update public.website_agent_connections set code_used_at = clock_timestamp() where agent_id = a.id;
    return public.website_agent_issue_tokens(a, p_access_sha256, p_refresh_sha256);
end;
$$;

-- Swaps a refresh token for a new pair; null when it is unknown, not this client's, or its agent is no longer active.
-- A repeat within 30 seconds is a client that lost the answer or two of its processes racing; a later one is a stolen token.
create function public.website_agent_refresh(p_old_refresh_sha256 text, p_client_id text, p_access_sha256 text, p_refresh_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.website_agent_tokens; a public.website_agents;
begin
    select * into t from public.website_agent_tokens where refresh_sha256 = p_old_refresh_sha256 for update;
    if t.agent_id is null or not exists(select 1 from public.website_agent_connections where agent_id = t.agent_id and client_id = p_client_id)
        then return null; end if;
    if t.refreshed_at is not null and t.refreshed_at < clock_timestamp() - interval '30 seconds' then
        perform public.website_agent_revoke_reused(t.agent_id);
        return null;
    end if;
    select * into a from public.website_agents where id = t.agent_id;
    if public.website_agent_status(a) <> 'active' then return null; end if;
    -- The 30 seconds count from the first use, so a repeat does not extend them.
    update public.website_agent_tokens set refreshed_at = coalesce(refreshed_at, clock_timestamp()) where refresh_sha256 = t.refresh_sha256;
    return public.website_agent_issue_tokens(a, p_access_sha256, p_refresh_sha256);
end;
$$;

-- The live agent a key or unexpired access token names, else null: unknown, revoked, expired or issued by someone no longer an Admin.
create or replace function public.website_agent_authenticate(p_key_sha256 text) returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('id', a.id, 'scopes', a.scopes, 'expiresAt', a.expires_at)
        from public.website_agents a where public.website_agent_status(a) = 'active' and a.id = coalesce(
            (select k.id from public.website_agents k where k.key_sha256 = p_key_sha256),
            (select t.agent_id from public.website_agent_tokens t where t.access_sha256 = p_key_sha256 and t.access_expires_at > clock_timestamp()));
$$;

revoke all on function public.website_agent_connect(uuid, uuid, text, text[], integer, bigint, text, text, text, text),
    public.website_agent_issue_tokens(public.website_agents, text, text), public.website_agent_revoke_reused(uuid),
    public.website_agent_exchange_code(text, text, text, text, text, text), public.website_agent_refresh(text, text, text, text)
    from public, anon, authenticated, service_role;
grant execute on function public.website_agent_connect(uuid, uuid, text, text[], integer, bigint, text, text, text, text),
    public.website_agent_exchange_code(text, text, text, text, text, text), public.website_agent_refresh(text, text, text, text) to service_role;

commit;
