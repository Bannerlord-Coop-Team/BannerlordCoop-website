begin;

alter table patreon_roles.memberships drop constraint memberships_last_error_check;
alter table patreon_roles.memberships add constraint memberships_last_error_check
  check (last_error in ('upstream_unavailable', 'account_unmatched',
    'policy_excluded', 'evidence_unavailable', 'reconciliation_failed'));

-- Keep the existing lease, generation and scheduling logic. Older workers that
-- omit the reason continue recording upstream_unavailable.
do $migration$
declare
  definition text := pg_get_functiondef(
    'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
  );
  old_assignment constant text := $old$update patreon_roles.memberships set last_error = 'upstream_unavailable',$old$;
  new_assignment constant text := $new$update patreon_roles.memberships set last_error =
            case p_input->>'reason'
              when 'policy_excluded' then 'policy_excluded'
              when 'evidence_unavailable' then 'evidence_unavailable'
              when 'reconciliation_failed' then 'reconciliation_failed'
              else 'upstream_unavailable'
            end,$new$;
begin
  if array_length(string_to_array(definition, old_assignment), 1) is distinct from 2 then
    raise exception 'Expected exactly one Patreon failure assignment';
  end if;
  execute replace(definition, old_assignment, new_assignment);
end;
$migration$;

commit;
