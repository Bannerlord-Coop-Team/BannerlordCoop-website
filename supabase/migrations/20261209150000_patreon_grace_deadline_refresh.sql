SET LOCAL lock_timeout = '5s';
-- If a reader holds the table, retry the checked release after the lock clears.

-- Failed checks keep the last successful role observation and record their own time.
alter table patreon_roles.memberships add column if not exists last_failed_at timestamptz;

-- The existing grace index lets the dispatcher and the worker share a deadline-ordered page walk.
-- Stop after the requested number of distinct claimable members, including across pages with no matches.
create or replace function patreon_roles.due_grace_checks(p_campaign text, p_limit integer)
returns table(member_id uuid, grace_due text, grace_server text)
language plpgsql stable
set search_path = ''
as $function$
declare
    deadline_now constant text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    after_due text := '';
    after_server text := '';
    selected_members uuid[] := '{}';
    candidate record;
begin
    loop
        for candidate in
            with page as materialized (
                select g.server_id, g.owner_id, g.account_id, g.patreon_user_id, g.link_generation, g.due_at
                from control_plane.hosting_subscription_grace g
                where g.provider = 'patreon' and g.campaign_id = p_campaign and g.due_at <= deadline_now
                    and (g.due_at, g.server_id) > (after_due, after_server)
                order by g.due_at, g.server_id limit 20
            )
            select g.server_id, g.due_at, m.member_id
            from page g
            left join control_plane.managed_servers s on s.server_id = g.server_id
                and s.owner_discord_user_id = g.owner_id and s.soft_deleted_at is null
            left join public.membership_heads h on s.server_id is not null and h.account_id::text = g.account_id
                and h.patreon_user_id = g.patreon_user_id and h.link_generation::text = g.link_generation
                and h.link_state = 'linked' and h.evidence->>'campaignId' = p_campaign
                and h.evidence->>'verifiedAt' < g.due_at
            left join patreon_roles.memberships m on m.member_id = (h.evidence->>'memberId')::uuid
                -- Prioritize the first post-deadline observation; later retries follow the regular queue.
                and coalesce(greatest(m.observed_at, m.last_failed_at), '-infinity'::timestamptz) < g.due_at::timestamptz
                and (m.due_at <= now() or m.due_at = m.observed_at + interval '6 hours')
            order by g.due_at, g.server_id
        loop
            after_due := candidate.due_at;
            after_server := candidate.server_id;
            if candidate.member_id is null or candidate.member_id = any(selected_members) then continue; end if;
            selected_members := array_append(selected_members, candidate.member_id);
            member_id := candidate.member_id;
            grace_due := candidate.due_at;
            grace_server := candidate.server_id;
            return next;
            if cardinality(selected_members) = p_limit then return; end if;
        end loop;
        if not found then return; end if;
    end loop;
end;
$function$;
revoke all on function patreon_roles.due_grace_checks(text, integer) from public, anon, authenticated, service_role;

do $migration$
declare
    claim_definition text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    dispatch_definition text := replace(pg_get_functiondef('patreon_roles.dispatch()'::regprocedure), chr(13), '');
    old_claim constant text := replace($old$with selected as materialized (
            select member_id, priority, due_at from patreon_roles.memberships
                where due_at <= now() order by priority desc, due_at, member_id limit 20
        ), claimed as ($old$, chr(13), '');
    new_claim constant text := replace($new$with urgent as materialized (
            select m.member_id, m.priority, m.due_at, g.grace_due, g.grace_server
            from patreon_roles.due_grace_checks(p_campaign, 20) g
            join patreon_roles.memberships m using (member_id)
        ), selected as materialized (
            select * from urgent
            union all
            (select m.member_id, m.priority, m.due_at, null::text, null::text from patreon_roles.memberships m
                where m.due_at <= now() and not exists (select 1 from urgent u where u.member_id = m.member_id)
                order by m.priority desc, m.due_at, m.member_id limit 20)
            order by grace_due, grace_server, priority desc, due_at, member_id limit 20
        ), claimed as ($new$, chr(13), '');
    old_order constant text := 'order by selected.priority desc, selected.due_at, claimed.member_id';
    new_order constant text := 'order by selected.grace_due, selected.grace_server, selected.priority desc, selected.due_at, claimed.member_id';
    old_failure constant text := 'due_at = least(due_at, now() + interval ''5 minutes'') where member_id = v_id;';
    new_failure constant text := 'last_failed_at = now(), ' || old_failure;
    old_dispatch constant text := 'or (v_state.scan_due > now() and not exists(';
    new_dispatch constant text := replace($new$or (v_state.scan_due > now()
            and not exists(select 1 from patreon_roles.due_grace_checks(v_state.campaign_id, 1))
            and not exists($new$, chr(13), '');
begin
    if position(new_claim in claim_definition) = 0 or position(new_order in claim_definition) = 0 then
        if cardinality(string_to_array(claim_definition, old_claim)) <> 2
            or cardinality(string_to_array(claim_definition, old_order)) <> 2 then
            raise exception 'Expected the original Patreon worker claim and ordering';
        end if;
        claim_definition := replace(replace(claim_definition, old_claim, new_claim), old_order, new_order);
    end if;
    if position(new_failure in claim_definition) = 0 then
        if cardinality(string_to_array(claim_definition, old_failure)) <> 2 then
            raise exception 'Expected the original Patreon worker failure schedule';
        end if;
        claim_definition := replace(claim_definition, old_failure, new_failure);
    end if;
    execute claim_definition;
    if position(new_dispatch in dispatch_definition) = 0 then
        if cardinality(string_to_array(dispatch_definition, old_dispatch)) <> 2 then
            raise exception 'Expected the original Patreon dispatcher condition';
        end if;
        execute replace(dispatch_definition, old_dispatch, new_dispatch);
    end if;
end;
$migration$;
