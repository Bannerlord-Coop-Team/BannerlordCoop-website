SET LOCAL lock_timeout = '5s';

-- Scheduling only. The worker owns the lease, generation, claim and success/failure writes.
-- Keep the original deadline for transport errors, prior funding and active grace.
create or replace function patreon_roles.next_check(identity_id text, outcome text, fallback timestamptz)
returns timestamptz language plpgsql stable set search_path = '' as $function$
declare
    account uuid;
    age interval;
    missing boolean := outcome in ('charge_not_reported','charge_missing','member_not_found');
begin
    if outcome is null or not (missing or outcome in ('review_required','nonqualifying',
        'charge_pending','charge_other','free_trial','gift_incomplete')) then return fallback; end if;

    -- OAuth completion refreshes linked_at even when the provider identity is unchanged.
    select a.user_id, now() - a.linked_at into account, age
    from public.patreon_accounts a join public.membership_heads h on h.account_id = a.user_id
        and h.patreon_user_id = a.patreon_user_id and h.link_state = 'linked'
    where a.patreon_user_id = identity_id and h.evidence->>'verification' is distinct from 'qualifying';
    if not found or (age >= interval '24 hours' and not missing) then return fallback; end if;
    if exists (select 1 from control_plane.hosting_subscription_grace g
        where g.account_id = account::text and g.provider = 'patreon' and g.due_at is not null)
        then return fallback; end if;
    if age < interval '2 hours' then return now() + interval '5 minutes'; end if;
    if age < interval '24 hours' then return now() + interval '30 minutes'; end if;

    -- A failed read cannot tell us whether this account used to qualify. Only old
    -- missing results need this indexed lookup across live and retained evidence.
    if exists (select 1 from control_plane.hosting_audit_event_reads e
        where e.correlation_id = account::text and e.action = 'hosting.membership.source_applied'
        and coalesce(e.safe_metadata_json::jsonb->>'provider', 'patreon') = 'patreon'
        and e.safe_metadata_json::jsonb->>'verification' = 'qualifying') then return fallback; end if;
    return now() + interval '6 hours';
end;
$function$;
revoke all on function patreon_roles.next_check(text,text,timestamptz) from public, anon, authenticated, service_role;

-- Replace only the two deadlines inside the existing fenced updates. A later
-- allocation-fence mismatch still overrides a completion with an immediate retry.
do $migration$
declare
    worker text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    failed constant text := $sql$due_at = least(due_at, now() + interval '5 minutes') where member_id = v_id;$sql$;
    completed constant text := $sql$then now() + interval '6 hours' else 'infinity'::timestamptz end,$sql$;
    retry constant text := replace($sql$due_at = patreon_roles.next_check(v_member.patreon_user_id,
                case when p_input->>'reason' in ('evidence_unavailable','policy_excluded') then p_input->>'detail' end,
                least(due_at, now() + interval '5 minutes')) where member_id = v_id;$sql$, chr(13), '');
    refresh constant text := replace($sql$then patreon_roles.next_check(p_input->>'userId',
                p_input #>> '{allocationEvidence,verification}', now() + interval '6 hours') else 'infinity'::timestamptz end,$sql$, chr(13), '');
begin
    if position(retry in worker) > 0 and position(refresh in worker) > 0 then return; end if;
    if cardinality(string_to_array(worker, failed)) <> 2 or cardinality(string_to_array(worker, completed)) <> 2 then
        raise exception 'Expected one Patreon failure deadline and one linked completion deadline';
    end if;
    execute replace(replace(worker, failed, retry), completed, refresh);
end;
$migration$;
