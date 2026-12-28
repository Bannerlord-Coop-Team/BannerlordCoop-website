SET LOCAL lock_timeout = '5s';

-- Failed reads already retry within five minutes. Change only the successful
-- completion deadline in the leased worker, before the allocation fence check.
do $migration$
declare
    worker text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    completed constant text := replace($sql$due_at = case when exists(select 1 from public.patreon_accounts
            where patreon_user_id = p_input ->> 'userId') then now() + interval '6 hours' else 'infinity'::timestamptz end,$sql$, chr(13), '');
    -- OAuth completion resets linked_at even when the identity is unchanged.
    refresh constant text := replace($sql$due_at = coalesce((
            select now() + case
                when p_input #>> '{allocationEvidence,verification}' in ('review_required','nonqualifying')
                    and a.linked_at > now() - interval '24 hours'
                then case when a.linked_at > now() - interval '2 hours' then interval '5 minutes' else interval '30 minutes' end
                else interval '6 hours' end
            from public.patreon_accounts a where a.patreon_user_id = p_input ->> 'userId'
        ), 'infinity'::timestamptz),$sql$, chr(13), '');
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
    if position(refresh in worker) > 0 then return; end if;
    if cardinality(string_to_array(worker, completed)) <> 2 then
        raise exception 'Expected one linked Patreon completion deadline';
    end if;
    execute replace(worker, completed, refresh);
end;
$migration$;
