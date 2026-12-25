-- No backfill. A live Discord reservation counts even before either person signs in.
begin;
set local lock_timeout = '1s';

-- Private storage keys, never Auth users. The same Discord identity always has
-- the same key whether it holds or gives a seat, regardless of current links.
create table nightly_gateway_v2.discord_subjects (
    discord_id text primary key check (discord_id ~ '^[0-9]{17,20}$'),
    subject_id uuid not null unique default gen_random_uuid()
);
revoke all on nightly_gateway_v2.discord_subjects from public, anon, authenticated, nightly_gateway_runtime;
grant select, insert on nightly_gateway_v2.discord_subjects to nightly_gateway_runtime;

-- The verified actor stays on the original device. This receipt records the
-- exact right selected for approval and the download issued against that right.
create table nightly_gateway_v2.device_proofs (
    device_id uuid primary key,
    source text not null check (source in ('direct', 'discord', 'website')),
    sponsor text not null,
    friend text not null,
    claim_id uuid,
    token_hash text check (token_hash ~ '^[0-9a-f]{64}$')
);
create index device_proofs_owner on nightly_gateway_v2.device_proofs (sponsor, friend);
revoke all on nightly_gateway_v2.device_proofs from public, anon, authenticated, nightly_gateway_runtime;
grant select, insert, update on nightly_gateway_v2.device_proofs to nightly_gateway_runtime;

-- Live v2 removal starts with website seats. Live v1 claims take Discord
-- seats before their grant foreign-key check. Follow both orders.
alter table nightly_gateway_v2.sponsorships add column revoked_at bigint, add column claim_id uuid;
alter table nightly_gateway_v2.sponsor_codes add column revoked_at bigint;
alter table nightly_gateway.sponsorships add column revoked_at bigint;
alter table nightly_gateway.supporter_grants add column revoked_at bigint, add column code_retired_at bigint;

-- Old gateways treat private Discord storage keys as unfunded website users.
-- Refuse even a grant deletion, which would otherwise cascade to active seats.
create function nightly_gateway_v2.require_sponsor_retirement()
returns trigger language plpgsql set search_path = pg_catalog
as $function$
begin
    raise exception 'Nightly seats, grants and codes must be retired by UPDATE only'
        using errcode = '55000';
end;
$function$;
revoke all on function nightly_gateway_v2.require_sponsor_retirement() from public, anon, authenticated;

create trigger keep_discord_grants before delete on nightly_gateway.supporter_grants
    for each row execute function nightly_gateway_v2.require_sponsor_retirement();
create trigger keep_discord_seats before delete on nightly_gateway.sponsorships
    for each row execute function nightly_gateway_v2.require_sponsor_retirement();
create trigger keep_website_codes before delete on nightly_gateway_v2.sponsor_codes
    for each row execute function nightly_gateway_v2.require_sponsor_retirement();
create trigger keep_website_seats before delete on nightly_gateway_v2.sponsorships
    for each row execute function nightly_gateway_v2.require_sponsor_retirement();

-- Keep both existing per-schema guards and locks. A retained, revoked row no
-- longer spends a seat. The Edge functions also serialize the combined pool.
create or replace function nightly_gateway.enforce_sponsorship_limit()
returns trigger language plpgsql set search_path = pg_catalog, nightly_gateway
as $function$
begin
    perform pg_advisory_xact_lock(hashtextextended(new.supporter_discord_user_id, 773413652));
    if (select count(*) >= 10 from nightly_gateway.sponsorships
        where supporter_discord_user_id = new.supporter_discord_user_id and revoked_at is null) then
        return null;
    end if;
    return new;
end;
$function$;

create or replace function nightly_gateway_v2.enforce_sponsorship_limit()
returns trigger language plpgsql set search_path = pg_catalog, nightly_gateway_v2
as $function$
begin
    perform pg_advisory_xact_lock(hashtextextended(new.supporter_account_id::text, 773413653));
    if (select count(*) >= 10 from nightly_gateway_v2.sponsorships
        where supporter_account_id = new.supporter_account_id and revoked_at is null) then
        return null;
    end if;
    return new;
end;
$function$;

commit;
