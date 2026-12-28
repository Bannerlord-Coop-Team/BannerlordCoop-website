SET LOCAL lock_timeout = '5s';

-- The existing leased, generation-fenced writes supply the ordinary deadline.
create or replace function patreon_roles.next_check(identity_id text, outcome text, fallback timestamptz)
returns timestamptz language plpgsql stable set search_path = '' as $function$
declare
    account uuid;
    owner_key text;
    age interval;
    funded boolean;
    missing boolean := outcome in ('charge_not_reported','charge_missing','member_not_found');
begin
    if outcome is null or not (missing or outcome in ('review_required','nonqualifying')) then return fallback; end if;

    -- OAuth completion resets linked_at even when the identity is unchanged.
    select a.user_id, now() - a.linked_at, h.evidence->>'verification' = 'qualifying',
           coalesce(w.principal_id, h.discord_user_id, h.account_id::text)
      into account, age, funded, owner_key
    from public.patreon_accounts a join public.membership_heads h on h.account_id = a.user_id
        and h.patreon_user_id = a.patreon_user_id and h.link_state = 'linked'
    left join control_plane.hosting_website_accounts w on w.account_id = h.account_id::text
    where a.patreon_user_id = identity_id;
    if not found then return fallback; end if;
    if age < interval '24 hours' then
        return least(fallback, now() + case when age < interval '2 hours'
            then interval '5 minutes' else interval '30 minutes' end);
    end if;

    -- Only old missing-charge and missing-member failures may be delayed.
    if not missing or funded or exists (
        select 1 from control_plane.managed_servers s
        where s.owner_discord_user_id = owner_key and s.soft_deleted_at is null
    ) or exists (
        select 1 from control_plane.hosting_subscription_grace g
        join control_plane.managed_servers s on s.server_id = g.server_id
            and s.owner_discord_user_id = g.owner_id and s.soft_deleted_at is null
        where g.account_id = account::text and g.provider = 'patreon' and g.due_at is not null
    ) or exists (
        select 1 from control_plane.hosting_audit_event_reads e
        where e.correlation_id = account::text and e.action = 'hosting.membership.source_applied'
        and coalesce(e.safe_metadata_json::jsonb->>'provider', 'patreon') = 'patreon'
        and e.safe_metadata_json::jsonb->>'verification' = 'qualifying'
    ) then return fallback; end if;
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
    -- Successful early refreshes must remain eligible for grace preemption.
    checks text := replace(pg_get_functiondef('patreon_roles.due_grace_checks(text,integer)'::regprocedure), chr(13), '');
    periodic constant text := $sql$m.due_at = m.observed_at + interval '6 hours'$sql$;
    expanded constant text := replace($sql$m.due_at in (m.observed_at + interval '6 hours',
                    m.observed_at + interval '30 minutes', m.observed_at + interval '5 minutes')$sql$, chr(13), '');
begin
    if position(expanded in checks) = 0 then
        if cardinality(string_to_array(checks, periodic)) <> 2 then
            raise exception 'Expected one periodic Patreon grace condition';
        end if;
        execute replace(checks, periodic, expanded);
    end if;
    if position(retry in worker) > 0 and position(refresh in worker) > 0 then return; end if;
    if cardinality(string_to_array(worker, failed)) <> 2 or cardinality(string_to_array(worker, completed)) <> 2 then
        raise exception 'Expected one Patreon failure deadline and one linked completion deadline';
    end if;
    execute replace(replace(worker, failed, retry), completed, refresh);
end;
$migration$;
