-- Give a due hosting grace its own creator-authenticated observation, ahead of routine role refresh.
-- Only the ordinary six-hour schedule can move forward; a claimed job and its retry keep their due time.
do $migration$
declare
    definition text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    old_claim constant text := replace($old$with selected as materialized (
            select member_id, priority, due_at from patreon_roles.memberships
                where due_at <= now() order by priority desc, due_at, member_id limit 20
        ), claimed as ($old$, chr(13), '');
    new_claim constant text := replace($new$with grace_checks as materialized (
            select distinct (h.evidence->>'memberId')::uuid as member_id
                from control_plane.hosting_subscription_grace g
                join control_plane.managed_servers s on s.server_id = g.server_id
                    and s.owner_discord_user_id = g.owner_id and s.soft_deleted_at is null
                join public.membership_heads h on h.account_id::text = g.account_id
                    and h.patreon_user_id = g.patreon_user_id and h.link_generation::text = g.link_generation
                    and h.link_state = 'linked'
                where g.provider = 'patreon' and g.campaign_id = p_campaign
                    and g.due_at <= to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                    and h.evidence->>'campaignId' = p_campaign and h.evidence->>'verifiedAt' < g.due_at
        ), urgent as materialized (
            select m.member_id, m.priority, m.due_at, true as grace_due
                from grace_checks g join patreon_roles.memberships m using (member_id)
                where m.due_at <= now() or m.due_at = m.observed_at + interval '6 hours'
        ), selected as materialized (
            select * from urgent
            union all
            (select m.member_id, m.priority, m.due_at, false as grace_due from patreon_roles.memberships m
                where m.due_at <= now() and not exists (select 1 from urgent u where u.member_id = m.member_id)
                order by m.priority desc, m.due_at, m.member_id limit 20)
            order by grace_due desc, priority desc, due_at, member_id limit 20
        ), claimed as ($new$, chr(13), '');
    old_order constant text := 'order by selected.priority desc, selected.due_at, claimed.member_id';
    new_order constant text := 'order by selected.grace_due desc, selected.priority desc, selected.due_at, claimed.member_id';
begin
    if position(new_claim in definition) > 0 and position(new_order in definition) > 0 then return; end if;
    if cardinality(string_to_array(definition, old_claim)) <> 2
        or cardinality(string_to_array(definition, old_order)) <> 2 then
        raise exception 'Expected the original Patreon worker claim and ordering';
    end if;
    execute replace(replace(definition, old_claim, new_claim), old_order, new_order);
end;
$migration$;
