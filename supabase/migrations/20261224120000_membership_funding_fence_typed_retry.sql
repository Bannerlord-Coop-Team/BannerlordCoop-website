begin;
set local lock_timeout = '5s';

-- A busy account lock is an expected outcome, so answer it with the typed retry the Edge store already
-- repeats instead of an error. The nested fences take the same lock again in this transaction and still raise
-- for their other callers, such as Auth deletion, which must roll back.
create or replace function public.membership_funding_fence(p_account_id uuid, p_provider text, p_discord_user_id text, p_deleted boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare snapshot jsonb;
begin
 perform set_config('lock_timeout',public.membership_lock_budget(),true);
 -- An unknown provider falls through to the provider fence's error.
 if (p_provider = 'patreon' or public.membership_provider_empty_evidence(p_provider) is not null)
  and not pg_try_advisory_xact_lock(hashtextextended(p_account_id::text, 702)) then return jsonb_build_object('version',2,'retry',true); end if;
 if p_provider is distinct from 'patreon' then return public.membership_provider_fence(p_account_id,p_provider,p_discord_user_id,p_deleted); end if;
 snapshot := public.membership_fence(p_account_id,p_discord_user_id,p_deleted);
 return (snapshot - 'version' - 'patreonUserId' - 'campaignId')
  || jsonb_build_object('version',2,'provider','patreon','providerUserId',snapshot->'patreonUserId','programId',snapshot->'campaignId');
end $$;

commit;
