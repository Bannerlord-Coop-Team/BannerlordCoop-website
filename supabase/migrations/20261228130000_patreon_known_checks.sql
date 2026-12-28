SET LOCAL lock_timeout = '5s';

-- Only the current lease and generation may acknowledge a check. A member 404
-- or an explicitly null charge and date cannot change a role or allocation.
do $migration$
declare
    worker text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    failed constant text := $sql$if p_operation = 'failed' then$sql$;
    checked constant text := replace($sql$if p_operation = 'failed' then
        if p_input->>'reason' = 'evidence_unavailable' and p_input->'validated' = 'true'::jsonb
            and p_input->>'detail' in ('charge_not_reported', 'member_not_found') then
            update patreon_roles.memberships m set
                last_error = p_input->>'detail',
                last_check_started_at = v_state.recent_runs[cardinality(v_state.recent_runs)],
                due_at = case when m.last_error = p_input->>'detail'
                    and a.linked_at <= now() - interval '24 hours'
                    and not m.eligible and m.website_user_id is null
                    and exists (select 1 from public.membership_heads h
                        where h.account_id = a.user_id and h.patreon_user_id = a.patreon_user_id
                        and h.link_state = 'linked' and h.evidence->>'verification' in ('review_required','nonqualifying'))
                    and not exists (select 1 from control_plane.hosting_subscription_grace g
                        where g.account_id = a.user_id::text and g.provider = 'patreon')
                    then v_state.recent_runs[cardinality(v_state.recent_runs)] + interval '30 minutes'
                    else m.due_at end
            from public.patreon_accounts a
            where m.member_id = v_id and a.patreon_user_id = m.patreon_user_id;
            if found then return jsonb_build_object('checked', true); end if;
        end if;$sql$, chr(13), '');
    -- A grace period opened after the check can still preempt its longer deadline.
    checks text := replace(pg_get_functiondef('patreon_roles.due_grace_checks(text,integer)'::regprocedure), chr(13), '');
    periodic constant text := $sql$m.due_at <= now() or m.due_at in ($sql$;
    expanded constant text := $sql$m.due_at <= now() or m.due_at = m.last_check_started_at + interval '30 minutes' or m.due_at in ($sql$;
begin
    if position(expanded in checks) = 0 then
        if cardinality(string_to_array(checks, periodic)) <> 2 then
            raise exception 'Expected one periodic Patreon grace condition';
        end if;
        execute replace(checks, periodic, expanded);
    end if;
    if position(checked in worker) > 0 then return; end if;
    if cardinality(string_to_array(worker, failed)) <> 2 then
        raise exception 'Expected one leased Patreon failure branch';
    end if;
    execute replace(worker, failed, checked);
end;
$migration$;
