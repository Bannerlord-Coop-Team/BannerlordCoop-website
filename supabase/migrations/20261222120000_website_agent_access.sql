begin;

-- Agents an administrator lets in, by an issued key or by signing in (OAuth 2.1), and the audit log of what each did (docs/agent-access.md).
-- No role, service_role included, may touch the tables; the website uses only the functions below.
create table public.website_agents (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(name) between 1 and 100 and name = btrim(name)),
    -- A new scope is a new migration that replaces this check.
    scopes text[] not null check (cardinality(scopes) >= 1 and scopes <@ array['vps.read', 'vps.order']::text[]),
    -- Hash only: the key itself is shown once and never stored. Null for an agent connected by signing in.
    key_sha256 text unique check (key_sha256 ~ '^[0-9a-f]{64}$'),
    -- Total first-term price the agent may ever order, in microcents (1 USD = 100,000,000).
    spend_limit_microcents bigint not null,
    -- No foreign keys: attribution must outlive the administrator's account.
    created_by uuid not null,
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    -- Revoked without an administrator means SQL revoked it because a spent code or refresh token came back.
    revoked_by uuid,
    revoked_at timestamptz,
    -- One minute of slack: created_at and expires_at read the clock separately.
    check (expires_at > created_at and expires_at <= created_at + interval '90 days 1 minute'),
    check (revoked_by is null or revoked_at is not null),
    check (case when 'vps.order' = any(scopes) then spend_limit_microcents between 1 and 100000000000 else spend_limit_microcents = 0 end)
);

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

create table public.website_agent_events (
    id uuid primary key default gen_random_uuid(),
    agent_id uuid not null references public.website_agents(id),
    action text not null check (action ~ '^[a-z][a-z0-9_]{0,63}$'),
    request jsonb not null check (octet_length(request::text) <= 8192),
    -- Set only for actions that spend money.
    idempotency_key uuid,
    amount_microcents bigint check (amount_microcents > 0),
    -- `failed` means nothing was applied; `started` that never settles counts as `unknown`.
    outcome text not null check (outcome in ('started', 'succeeded', 'failed', 'unknown')),
    error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
    result jsonb,
    started_at timestamptz not null default clock_timestamp(),
    finished_at timestamptz,
    check ((idempotency_key is null) = (amount_microcents is null)),
    check ((outcome = 'started') = (finished_at is null))
);
create index website_agent_events_agent_idx on public.website_agent_events (agent_id, started_at desc);
create index website_agent_events_recent_idx on public.website_agent_events (started_at desc);
-- A failed attempt frees its idempotency key for a retry; any other outcome holds it.
create unique index website_agent_events_key_idx on public.website_agent_events (agent_id, idempotency_key) where outcome <> 'failed';

alter table public.website_agents enable row level security;
alter table public.website_agent_connections enable row level security;
alter table public.website_agent_tokens enable row level security;
alter table public.website_agent_events enable row level security;
revoke all on public.website_agents, public.website_agent_connections, public.website_agent_tokens, public.website_agent_events
    from public, anon, authenticated, service_role;

-- Keeps attribution permanent: an agent may only be revoked once and an event only settled once; nothing is deleted.
create function public.website_agent_guard_change() returns trigger language plpgsql set search_path = '' as $$
begin
    if tg_op = 'UPDATE' and tg_table_name = 'website_agents' then
        if old.revoked_at is null and new.revoked_at is not null
            and to_jsonb(new) - array['revoked_at', 'revoked_by'] = to_jsonb(old) - array['revoked_at', 'revoked_by'] then
            return new;
        end if;
    elsif tg_op = 'UPDATE' then
        if old.outcome = 'started' and new.outcome <> 'started'
            and to_jsonb(new) - array['outcome', 'error_code', 'result', 'finished_at']
              = to_jsonb(old) - array['outcome', 'error_code', 'result', 'finished_at'] then
            return new;
        end if;
    end if;
    raise insufficient_privilege using message = format('%s refused on %s', tg_op, tg_table_name);
end;
$$;
create trigger website_agents_revoke_only before update or delete on public.website_agents
    for each row execute function public.website_agent_guard_change();
create trigger website_agents_no_truncate before truncate on public.website_agents
    for each statement execute function public.website_agent_guard_change();
create trigger website_agent_events_settle_only before update or delete on public.website_agent_events
    for each row execute function public.website_agent_guard_change();
create trigger website_agent_events_no_truncate before truncate on public.website_agent_events
    for each statement execute function public.website_agent_guard_change();

-- Whether a user currently holds the protected Admin role; an issuer who loses it disables their agents.
create function public.website_agent_is_admin(p_user_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
    select exists(select 1 from auth.users u where u.id = p_user_id and u.raw_app_meta_data->>'role' = 'Admin'
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp()));
$$;

-- Whether an agent works: only an `active` one authenticates and acts. An approval its client never picked up is as good as expired.
create function public.website_agent_status(p_agent public.website_agents) returns text language sql stable security definer set search_path = '' as $$
    select case
        when p_agent.revoked_at is not null then 'revoked'
        when p_agent.expires_at <= clock_timestamp() then 'expired'
        when exists(select 1 from public.website_agent_connections
            where agent_id = p_agent.id and code_used_at is null and code_expires_at <= clock_timestamp()) then 'expired'
        when not public.website_agent_is_admin(p_agent.created_by) then 'issuer_not_admin'
        else 'active'
    end;
$$;

-- The live agent a key or unexpired access token names, else null: unknown, revoked, expired or issued by someone no longer an Admin.
create function public.website_agent_authenticate(p_key_sha256 text) returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('id', a.id, 'scopes', a.scopes, 'expiresAt', a.expires_at)
        from public.website_agents a where public.website_agent_status(a) = 'active' and a.id = coalesce(
            (select k.id from public.website_agents k where k.key_sha256 = p_key_sha256),
            (select t.agent_id from public.website_agent_tokens t where t.access_sha256 = p_key_sha256 and t.access_expires_at > clock_timestamp()));
$$;

-- Requires a live Admin session of the administrator themselves, never an impersonated one.
create function public.website_agent_require_admin(p_admin_id uuid, p_session_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
    if not public.website_agent_is_admin(p_admin_id)
        or not exists(select 1 from auth.sessions where id = p_session_id and user_id = p_admin_id)
        or exists(select 1 from public.website_impersonation_sessions where session_id = p_session_id)
        then raise insufficient_privilege; end if;
end;
$$;

-- Creates an agent. Password sessions are refused: people sign in by Google, Discord or email code, so only automation has one.
create function public.website_agent_create(p_admin_id uuid, p_session_id uuid, p_name text, p_scopes text[],
    p_key_sha256 text, p_expires_in_days integer, p_spend_limit_microcents bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created_id uuid;
begin
    perform public.website_agent_require_admin(p_admin_id, p_session_id);
    if exists(select 1 from auth.mfa_amr_claims where session_id = p_session_id and authentication_method = 'password')
        then raise insufficient_privilege; end if;
    insert into public.website_agents(name, scopes, key_sha256, spend_limit_microcents, created_by, expires_at)
        values(p_name, p_scopes, p_key_sha256, p_spend_limit_microcents, p_admin_id, clock_timestamp() + make_interval(days => p_expires_in_days))
        returning id into created_id;
    return created_id;
end;
$$;

-- Revokes an agent from its next request on; one already revoked keeps its first revocation.
create function public.website_agent_revoke(p_admin_id uuid, p_session_id uuid, p_agent_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
    perform public.website_agent_require_admin(p_admin_id, p_session_id);
    update public.website_agents set revoked_at = clock_timestamp(), revoked_by = p_admin_id where id = p_agent_id and revoked_at is null;
end;
$$;

-- First-term price an agent has ordered or may have ordered; only definite failures give their amount back.
create function public.website_agent_spent(p_agent_id uuid) returns bigint language sql stable security definer set search_path = '' as $$
    select coalesce(sum(amount_microcents), 0)::bigint from public.website_agent_events where agent_id = p_agent_id and outcome <> 'failed';
$$;

-- Every agent (never its hashes) and the newest events, for the admin page.
create function public.website_agent_overview() returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object(
        'agents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'scopes', a.scopes,
                'spendLimitMicrocents', a.spend_limit_microcents, 'spentMicrocents', public.website_agent_spent(a.id),
                'createdBy', a.created_by, 'expiresAt', a.expires_at, 'status', public.website_agent_status(a)) order by a.created_at desc)
            from public.website_agents a), '[]'::jsonb),
        'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'agentId', e.agent_id, 'action', e.action, 'request', e.request,
                'amountMicrocents', e.amount_microcents, 'outcome', e.outcome, 'errorCode', e.error_code, 'startedAt', e.started_at) order by e.started_at desc)
            from (select * from public.website_agent_events order by started_at desc limit 100) e), '[]'::jsonb));
$$;

-- Records an administrator's approval: a new agent and the code its client exchanges. `website_agent_create` refuses anyone else.
create function public.website_agent_connect(p_admin_id uuid, p_session_id uuid, p_name text, p_scopes text[], p_expires_in_days integer,
    p_spend_limit_microcents bigint, p_client_id text, p_redirect_uri text, p_code_challenge text, p_code_sha256 text)
returns void language plpgsql security definer set search_path = '' as $$
declare new_agent_id uuid;
begin
    new_agent_id := public.website_agent_create(p_admin_id, p_session_id, p_name, p_scopes,
        p_key_sha256 => null, p_expires_in_days => p_expires_in_days, p_spend_limit_microcents => p_spend_limit_microcents);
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

-- Admits one action. A started action is recorded before it runs, and so is one refused for its scope or spend limit.
-- Inactive agents, rate-limited calls and repeated idempotency keys add no row: they did nothing new, and rows would grow with every retry.
-- The agent row lock serializes one agent's revocation, rate limit, idempotency and spend limit checks, across all its tokens.
create function public.website_agent_begin(p_agent_id uuid, p_action text, p_scope text, p_request jsonb,
    p_idempotency_key uuid default null, p_amount_microcents bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.website_agents; previous public.website_agent_events; denial text; event_id uuid;
begin
    select * into a from public.website_agents where id = p_agent_id for update;
    if a.id is null or public.website_agent_status(a) <> 'active'
        then return jsonb_build_object('status', 'denied', 'code', 'agent_inactive'); end if;
    -- Any scope but a read must reserve its money and be retry-safe.
    if p_scope <> 'vps.read' and (p_idempotency_key is null or p_amount_microcents is null) then raise invalid_parameter_value; end if;
    if (select count(*) from public.website_agent_events where agent_id = a.id and started_at > clock_timestamp() - interval '1 minute') >= 30
        then return jsonb_build_object('status', 'denied', 'code', 'rate_limited'); end if;

    -- A read has no idempotency key or amount, so its NULLs match no earlier event here and never exceed the spend limit below.
    select * into previous from public.website_agent_events
        where agent_id = a.id and idempotency_key = p_idempotency_key and outcome <> 'failed';
    if previous.id is not null then
        if previous.action <> p_action or previous.request <> p_request
            then return jsonb_build_object('status', 'denied', 'code', 'idempotency_key_reused'); end if;
        if previous.outcome = 'succeeded' then return jsonb_build_object('status', 'replay', 'result', previous.result); end if;
        return jsonb_build_object('status', 'denied', 'code', 'outcome_unknown');
    end if;

    denial := case when not p_scope = any(a.scopes) then 'scope_missing'
        when public.website_agent_spent(a.id) + p_amount_microcents > a.spend_limit_microcents then 'spend_limit_exceeded' end;
    insert into public.website_agent_events(agent_id, action, request, idempotency_key, amount_microcents, outcome, error_code, finished_at)
        values(a.id, p_action, p_request, p_idempotency_key, p_amount_microcents, case when denial is null then 'started' else 'failed' end,
            denial, case when denial is null then null else clock_timestamp() end)
        returning id into event_id;
    if denial is not null then return jsonb_build_object('status', 'denied', 'code', denial); end if;
    return jsonb_build_object('status', 'started', 'eventId', event_id);
end;
$$;

-- Settles a started event once.
create function public.website_agent_finish(p_event_id uuid, p_outcome text, p_error_code text default null, p_result jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
    update public.website_agent_events set outcome = p_outcome, error_code = p_error_code, result = p_result, finished_at = clock_timestamp()
        where id = p_event_id and outcome = 'started';
    if not found then raise no_data_found; end if;
end;
$$;

revoke all on function public.website_agent_guard_change(), public.website_agent_is_admin(uuid),
    public.website_agent_status(public.website_agents), public.website_agent_authenticate(text),
    public.website_agent_require_admin(uuid, uuid), public.website_agent_create(uuid, uuid, text, text[], text, integer, bigint),
    public.website_agent_revoke(uuid, uuid, uuid), public.website_agent_spent(uuid), public.website_agent_overview(),
    public.website_agent_connect(uuid, uuid, text, text[], integer, bigint, text, text, text, text),
    public.website_agent_issue_tokens(public.website_agents, text, text), public.website_agent_revoke_reused(uuid),
    public.website_agent_exchange_code(text, text, text, text, text, text), public.website_agent_refresh(text, text, text, text),
    public.website_agent_begin(uuid, text, text, jsonb, uuid, bigint), public.website_agent_finish(uuid, text, text, jsonb)
    from public, anon, authenticated, service_role;
grant execute on function public.website_agent_authenticate(text),
    public.website_agent_create(uuid, uuid, text, text[], text, integer, bigint), public.website_agent_revoke(uuid, uuid, uuid),
    public.website_agent_overview(), public.website_agent_connect(uuid, uuid, text, text[], integer, bigint, text, text, text, text),
    public.website_agent_exchange_code(text, text, text, text, text, text), public.website_agent_refresh(text, text, text, text),
    public.website_agent_begin(uuid, text, text, jsonb, uuid, bigint), public.website_agent_finish(uuid, text, text, jsonb) to service_role;

commit;
