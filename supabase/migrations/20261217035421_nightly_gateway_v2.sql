-- Nightly access v2 (nightly-gateway/V2_CONTRACT.md): installer device sessions, sponsorship and download
-- sessions keyed by website account (auth.users.id) instead of Discord user. V1's nightly_gateway schema is untouched.
-- Account ids carry no foreign key to auth.users so this schema stays private to the gateway roles.
begin;

create schema if not exists nightly_gateway_v2;
revoke all on schema nightly_gateway_v2 from public, anon, authenticated;
grant usage on schema nightly_gateway_v2 to nightly_gateway_runtime;

create table nightly_gateway_v2.device_sessions (
    id uuid primary key,
    device_secret_hash text not null unique,
    user_code text not null unique,
    status text not null,
    account_id uuid,
    sponsor_account_id uuid,
    created_at bigint not null,
    expires_at bigint not null,
    authorized_at bigint,
    constraint device_sessions_secret_hash check (device_secret_hash ~ '^[0-9a-f]{64}$'),
    constraint device_sessions_user_code check (user_code ~ '^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$'),
    constraint device_sessions_status check (status in ('pending', 'awaiting-sponsor', 'approved', 'declined', 'consumed')),
    constraint device_sessions_bound_account check (status = 'pending' or account_id is not null),
    constraint device_sessions_approved_sponsor check (status not in ('approved', 'consumed') or sponsor_account_id is not null),
    constraint device_sessions_created_at check (created_at > 0),
    constraint device_sessions_expires_at check (expires_at >= created_at),
    constraint device_sessions_authorized_at check (authorized_at is null or authorized_at >= created_at)
);

create index device_sessions_expiry on nightly_gateway_v2.device_sessions(expires_at);

create table nightly_gateway_v2.sponsor_codes (
    supporter_account_id uuid primary key,
    code_hash text not null unique,
    updated_at bigint not null,
    constraint sponsor_codes_hash check (code_hash ~ '^[0-9a-f]{64}$'),
    constraint sponsor_codes_updated_at check (updated_at > 0)
);

create table nightly_gateway_v2.sponsorships (
    supporter_account_id uuid not null,
    sponsored_account_id uuid not null unique,
    created_at bigint not null,
    primary key (supporter_account_id, sponsored_account_id),
    constraint sponsorships_distinct_accounts check (supporter_account_id <> sponsored_account_id),
    constraint sponsorships_created_at check (created_at > 0)
);

create index sponsorships_supporter on nightly_gateway_v2.sponsorships(supporter_account_id, created_at);

-- The Worker reads token_hash and expires_at to authorize v2 download tokens; both columns are a contract with it.
create table nightly_gateway_v2.download_sessions (
    token_hash text primary key,
    device_session_id uuid unique references nightly_gateway_v2.device_sessions(id) on delete cascade,
    account_id uuid not null,
    sponsor_account_id uuid not null,
    created_at bigint not null,
    expires_at bigint not null,
    constraint download_sessions_token_hash check (token_hash ~ '^[0-9a-f]{64}$'),
    constraint download_sessions_created_at check (created_at > 0),
    constraint download_sessions_expires_at check (expires_at >= created_at)
);

create index download_sessions_expiry on nightly_gateway_v2.download_sessions(expires_at);
create index download_sessions_sponsor on nightly_gateway_v2.download_sessions(sponsor_account_id);

create function nightly_gateway_v2.enforce_sponsorship_limit()
returns trigger
language plpgsql
set search_path = pg_catalog, nightly_gateway_v2
as $function$
begin
    -- Serialize claims for one sponsor so concurrent requests cannot both take the tenth seat.
    perform pg_advisory_xact_lock(hashtextextended(new.supporter_account_id::text, 773413653));
    if (
        select count(*) >= 10
        from nightly_gateway_v2.sponsorships
        where supporter_account_id = new.supporter_account_id
    ) then
        return null;
    end if;
    return new;
end;
$function$;

revoke all on function nightly_gateway_v2.enforce_sponsorship_limit() from public, anon, authenticated;
grant execute on function nightly_gateway_v2.enforce_sponsorship_limit() to nightly_gateway_runtime;

create trigger enforce_sponsorship_limit
before insert on nightly_gateway_v2.sponsorships
for each row execute function nightly_gateway_v2.enforce_sponsorship_limit();

grant select, insert, update, delete on all tables in schema nightly_gateway_v2 to nightly_gateway_runtime;
alter default privileges in schema nightly_gateway_v2 revoke all on tables from public, anon, authenticated;
alter default privileges in schema nightly_gateway_v2 grant select, insert, update, delete on tables to nightly_gateway_runtime;

comment on schema nightly_gateway_v2 is
    'Private durable state for nightly access v2 (website accounts); not exposed through the Supabase Data API.';

commit;
