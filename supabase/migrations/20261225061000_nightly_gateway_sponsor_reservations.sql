-- No backfill. A live Discord reservation counts even before either person signs in.
begin;
set local lock_timeout = '1s';

-- An opaque sponsor reference for a Discord member without a website identity.
-- Only the gateway can allocate one. It is never an Auth user or a sign-in credential.
create table nightly_gateway_v2.discord_sponsors (
    discord_id text primary key check (discord_id ~ '^[0-9]{17,20}$'),
    sponsor_key uuid not null unique default gen_random_uuid()
);
revoke all on nightly_gateway_v2.discord_sponsors from public, anon, authenticated, nightly_gateway_runtime;
grant select, insert on nightly_gateway_v2.discord_sponsors to nightly_gateway_runtime;

-- NULL means active. Pin a carried pair so a subsequent identity change cannot
-- move the same seat to another account. Keep the original grant hash on retirement.
alter table nightly_gateway.supporter_grants
    add column revoked_at bigint,
    add column code_retired_at bigint;
alter table nightly_gateway.sponsorships
    add column revoked_at bigint,
    add column linked_sponsor_id uuid,
    add column linked_account_id uuid;
alter table nightly_gateway_v2.sponsorships add column revoked_at bigint;
alter table nightly_gateway_v2.sponsor_codes add column revoked_at bigint;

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
    -- A reservation already held before linking may join a full pool. This
    -- exception requires the exact active binding, never just a matching name.
    if (select count(*) >= 10 from nightly_gateway_v2.sponsorships
        where supporter_account_id = new.supporter_account_id and revoked_at is null)
       and not exists (select 1 from nightly_gateway.sponsorships
                       where linked_sponsor_id = new.supporter_account_id
                         and linked_account_id = new.sponsored_account_id and revoked_at is null) then
        return null;
    end if;
    return new;
end;
$function$;

commit;
