SET LOCAL lock_timeout = '5s';

-- Only the leased, generation-fenced worker writes these diagnostics. Older workers
-- still send the coarse reason alone. Unknown details never reach the table.
do $migration$
declare
    details constant text[] := array[
        'member_not_found', 'invalid_json', 'empty_response', 'oversized_response', 'invalid_document',
        'invalid_resource', 'missing_relationship', 'campaign_missing', 'tier_price_missing', 'invalid_tiers',
        'invalid_billing', 'patron_invalid', 'charge_invalid', 'gift_flag_invalid', 'trial_flag_invalid',
        'charge_date_invalid', 'entitlement_invalid', 'incomplete_page', 'member_mismatch', 'campaign_mismatch',
        'billing_flags_invalid', 'charge_pending', 'charge_missing', 'charge_other', 'rate_limited', 'http_error',
        'body_timeout', 'currency_mismatch', 'tier_campaign_mismatch', 'free_trial', 'future_charge',
        'verification_conflict', 'patron_former', 'patron_missing', 'gift_incomplete',
        'charge_not_reported', 'patreon_identity_changed'
    ];
    worker text := replace(pg_get_functiondef(
        'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
    ), chr(13), '');
    detail constant text := format($sql$when p_input->>'detail' = any(%L::text[]) then p_input->>'detail'$sql$, details);
    failed constant text := replace($sql$case p_input->>'reason'
              when 'policy_excluded' then 'policy_excluded'
              when 'evidence_unavailable' then 'evidence_unavailable'
              when 'reconciliation_failed' then 'reconciliation_failed'
              else 'upstream_unavailable'
            end$sql$, chr(13), '');
    completed constant text := $sql$then 'account_unmatched' else null end$sql$;
    new_failed constant text := 'case ' || detail || ' else ' || failed || ' end';
    new_completed constant text := $sql$then 'account_unmatched'
            when p_input #>> '{allocationEvidence,verification}' = 'review_required' then case $sql$ || detail || ' end else null end';
begin
    if position(new_failed in worker) > 0 and position(new_completed in worker) > 0 then return; end if;
    if cardinality(string_to_array(worker, failed)) <> 2 or cardinality(string_to_array(worker, completed)) <> 2 then
        raise exception 'Expected the Patreon failure and completion writes';
    end if;
    execute replace(replace(worker, failed, new_failed), completed, new_completed);
    -- Take ACCESS EXCLUSIVE last. The next migration validates after this batch commits.
    execute format('alter table patreon_roles.memberships
        drop constraint memberships_last_error_check,
        add constraint memberships_last_error_check check (last_error = any(%L::text[])) not valid',
        details || array['upstream_unavailable','account_unmatched','policy_excluded','evidence_unavailable','reconciliation_failed']);
end
$migration$;
