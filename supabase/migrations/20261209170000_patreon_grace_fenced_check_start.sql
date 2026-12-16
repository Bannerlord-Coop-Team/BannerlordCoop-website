SET LOCAL lock_timeout = '5s';

-- Keep the successful role observation and recorded failure times for their existing consumers.
-- Grace priority uses the start of the latest outcome accepted under the live worker lease.
alter table patreon_roles.memberships add column if not exists last_check_started_at timestamptz;

do $migration$
declare
    worker text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    checks text := replace(pg_get_functiondef('patreon_roles.due_grace_checks(text,integer)'::regprocedure), chr(13), '');
    attempt constant text := 'last_check_started_at = v_state.recent_runs[cardinality(v_state.recent_runs)],';
    old_success constant text := 'eligible = v_eligible, website_user_id = v_new_user, observed_at = now(),';
    new_success constant text := old_success || ' ' || attempt;
    old_failure constant text := 'last_failed_at = now(),';
    new_failure constant text := old_failure || ' ' || attempt;
    old_priority constant text := 'coalesce(greatest(m.observed_at, m.last_failed_at),';
    -- A legacy outcome has no fenced start; give it one priority check.
    new_priority constant text := 'coalesce(m.last_check_started_at,';
begin
    -- acquire writes its start to recent_runs under the same singleton lease; accepted
    -- completion and failure paths already fence the worker token and member generation.
    if position(new_success in worker) = 0 or position(new_failure in worker) = 0 then
        if cardinality(string_to_array(worker, old_success)) <> 2
            or cardinality(string_to_array(worker, old_failure)) <> 2 then
            raise exception 'Expected the original Patreon role observation and failure writes';
        end if;
        execute replace(replace(worker, old_success, new_success), old_failure, new_failure);
    end if;
    if position(new_priority in checks) = 0 then
        if cardinality(string_to_array(checks, old_priority)) <> 2 then
            raise exception 'Expected the original Patreon grace priority condition';
        end if;
        execute replace(checks, old_priority, new_priority);
    end if;
end;
$migration$;
