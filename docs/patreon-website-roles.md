# Patreon Standard Server membership benefit

Link a Patreon account from the website's Account page. A current, paid
membership in the configured **Mega Supporter** tier grants the existing
**Standard Server** role to that linked Supabase user. Tier `28995946` was
confirmed in the Patreon tier editor as $20/month on September 7, 2026; verify
its campaign with the creator API before activation. IDs are deployment
configuration, not hardcoded authorization.

This builds on [Patreon account linking](patreon-account-linking.md). The role
worker uses `public.patreon_accounts.patreon_user_id`; emails can differ and
email matches, display names and editable user metadata cannot establish a
link. Each Patreon identity can belong to only one website account. Existing
OAuth client credentials and same-account linking identity are reused. The
integrated onboarding adapter also requests ephemeral membership evidence under
its separate CP policy, without creator-token reuse. The
worker reads campaign memberships with a creator token; individual users'
OAuth tokens are still discarded.

## Membership and manual roles

- A currently entitled configured tier and a successful charge qualify. Gifted
  memberships qualify; free trials do not. Declined, refunded, fraudulent and
  deleted charges do not qualify. Missing or unknown billing information is
  retried without changing a role.
- Cancelling while the paid period remains entitled keeps the role. Losing the
  tier revokes only this integration's grant. Signing out of the site does not
  unlink an account or revoke membership.
- Only an unset role or `User` is promoted. Admin, Premium Server, Server Manager,
  Developer, Helper, manually granted Standard Server and unknown roles remain
  unchanged. Deleted, unconfirmed or currently banned website accounts do not
  receive a grant.
- Each grant has a marker in protected Auth `app_metadata`. Saving a role in the
  administrator UI clears that marker, including when saving Standard Server
  again. A later cancellation preserves that manual grant. Manually setting
  `User` while membership is eligible is not a permanent exclusion: the next
  successful refresh can grant Standard Server again.
- The legacy console owner/operator writers have been removed. Historical console metadata and applied SQL migrations remain untouched; current managed-server permissions come from the control plane.
- Changing/deleting an OAuth link immediately withdraws the old integration
  grant in the same database transaction. New links schedule verification;
  cached membership records do not transfer a grant to another account.
- The role policy changes website roles only. The optional [allocation webhook
  integration](patreon-allocation-webhooks.md) independently refreshes the $20+
  allocation allowance. A complete creator read without an entitled tier listed at
  $20+ records [confirmed loss](subscription-expiry-evidence.md), which starts the
  control plane's 72-hour grace; role revocation alone never deletes servers.

## Worker and persistence

`patreon-roles` is one Supabase Edge Function with two authenticated modes:

1. Patreon POSTs a V2 member webhook. The handler checks the HMAC-MD5 signature
   against the exact raw body and checks the configured campaign. It durably
   queues a member ID and returns 202; webhook payloads never set roles directly.
2. Linking an account queues its known memberships at higher priority. If the
   identity has not been discovered, linking starts a fresh, fenced scan.
3. Database triggers call the private `patreon_roles.dispatch()` function after
   queue changes. It enqueues an authenticated `pg_net` HTTP request in the same
   transaction. HTTP delivery starts **after commit**, so the worker sees the
   committed link and queue. There is no wait for a cron tick on the normal path.
4. The worker acquires one durable two-minute lease and reads at most 20 due
   memberships from the fixed Patreon V2 API origin. Account-link work comes
   first, followed by webhook events and periodic recovery. Role projection
   rechecks the current link and locks the Auth row. Lease tokens and member
   generations fence stale results. Releasing the lease wakes any remaining work.

A two-minute dispatch lease coalesces duplicate events and expires if an HTTP
request is lost. At most three worker batches may start in a rolling minute,
each limited to 20 member reads and one discovery request. Events received while
a worker runs remain queued; release dispatches
another batch. Work deferred by the request budget remains durable.

The recovery cron runs a **local database check every five minutes**, calling
`patreon_roles.dispatch()`. It sends **no HTTP request when nothing is due**. It
recovers lost wakeups, expired worker leases and failed jobs without restoring
1,440 unconditional Edge Function calls per day. Linking and relinking wake
the worker and reset the link age. Recovery cadence, backlog and upstream
outages can delay a check beyond its scheduled time.

For the first 24 hours after linking, a completed review or nonqualifying
result can only bring the next check forward. The worker takes the earlier
of the ordinary deadline and five minutes for the first two hours, then
30 minutes for the rest of the day. Failed reads keep their five-minute
retry. Grace deadlines can still preempt a periodic check.

After 24 hours the ordinary schedule applies. A successful qualifying check
always uses six hours. Unlinked members sleep until a webhook or link wakes them.
Discovery runs initially and every six hours. It reads identity mappings in pages
of 100, fetching individual membership/billing records only for linked identities
or explicitly queued events. With 299 known, unlinked members and no events, a
quiet day needs roughly 12 worker invocations for four three-page discovery scans,
rather than 1,440 timer invocations and repeated individual membership reads.
During upgrade, all existing deadlines remain intact, including periodic refreshes,
queued events and unfinished claims. Each member adopts the new schedule only
after its next completed or failed check. Release the schedule through the
ControlPlane catalog with `20261228060000_patreon_recheck_schedule.sql`.

Discovery persists the V2 `meta.pagination.cursors.next` cursor. Legacy next links
must match the fixed campaign URL and agree with metadata. Scans are capped at
1,000 pages and 100,000 memberships. Unknown-account linking restarts the cursor
with a new generation, preventing an in-flight page from losing that request.
A partial scan never revokes an unseen membership.

A linked member GET returning 404 or a fully validated response with null
charge status and date can return a `checked` receipt. This records the check start and
diagnostic without changing roles, funding evidence or the last successful
observation. The worker can continue discovery and return 200. Uncharged gifts
still use the normal eligibility rules. A repeated identical diagnostic backs
off to 30 minutes only after 24 hours linked, with a review or nonqualifying
head, no eligible or assigned role and no Patreon grace. Other such checks
keep the five-minute retry. Events, relinks and grace can bring a check forward.

Deploy the website worker first. Then release `20261228130000_patreon_known_checks.sql`
through the ControlPlane catalog. Until then the worker keeps the existing
five-minute retries and 503 for linked checks. The new SQL requires an explicit
`validated` flag. Incomplete responses and provider or database errors still
return 503, even alongside a saved check or when an unlinked job is parked.
The worker rejects partial HTTP responses and JSON documents with nonempty
or malformed `errors`, even when they also contain usable membership data.
Only an HTTP 404 from the individual member endpoint counts as a missing
member. Missing evidence preserves prior grants. Investigate persistent 404s.

The private `patreon_roles` schema has RLS and no browser access. Its sole public
RPC is executable only by `service_role`. Durable intent, membership snapshots,
role projection and audit updates are transactional. A trigger on the existing
account-link table serializes link changes with worker commits. Scheduling
reads hosting grace state without modifying servers or grants.

## Activation

Source changes do not deploy, set secrets, register a webhook or activate event dispatch.
The existing `PATREON_CLIENT_ID`, `PATREON_CLIENT_SECRET`, `PATREON_REDIRECT_URI`
and `PATREON_SITE_URL` configure identity linking. They are not campaign API
access tokens and are not sufficient for unattended membership refresh.

1. Reuse the existing Patreon **V2** client for the owning campaign. Obtain a
   creator access token with `campaigns` and `campaigns.members` access from the
   campaign owner. Member email/address scopes are unnecessary. Use
   `w:campaigns.webhook` only if registering webhooks through the API. Do not
   register a duplicate client. The separate onboarding adapter requires its reviewed
   `identity identity.memberships` scope; this is not creator-token authority.
   Confirm the campaign/tier IDs and real paid, cancelled-but-entitled, expired,
   gifted and trial response shapes in staging.
2. **Do not replay applied PR104 migrations.** Parent-refreshed history confirms
   `20260907220000_patreon_website_roles.sql` and
   `20260907230000_atomic_live_console_assignments.sql` applied. Their exact main
   `f012d9412d98a1e8f50bcc3887c655a813959500` bytes remain canonical forever.
   Presence does not prove remote bytes or enablement. Coordinate the upgrade-only
   25-version/fixed10-exception union through CP's exact release catalog. Pending
   website080002 then080003 add fail-closed locking and atomic role intent writing.
   Apply only after separate parent/reviewer authorization; missing RPCs fail closed.
   Then apply `20260908030000_patreon_event_reconciliation.sql` after both
   membership migrations. It preserves their shared advisory fence, bounded lock
   waits and Auth-before-FK locking. The website inventory now contains 26 versions
   with the same 10 historical representation exceptions. It leaves dispatch
   disabled until explicitly activated and preserves all legacy deadlines, queued
   work and role ownership. The next successful reconciliation adopts the new
   schedule. No applied migration is rewritten.
   Old workers can still submit the previous discovery format during rollout.
3. Set these additional Edge Function secrets using the Dashboard or an
   owner-only environment file, never command arguments or frontend variables:

   ```text
   PATREON_CAMPAIGN_ID=<verified campaign ID>
   PATREON_STANDARD_TIER_ID=28995946
   PATREON_CREATOR_ACCESS_TOKEN=<creator token>
   PATREON_CREATOR_REFRESH_TOKEN=<creator refresh token issued with it>
   PATREON_WEBHOOK_SECRET=<secret of the exact webhook registration>
   PATREON_SYNC_SECRET=<independent random scheduler secret>
   ```

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. All values
   must be present before the function starts. The first authenticated RPC pins
   campaign and tier durably; changing them requires an explicit migration.
   `PATREON_CREATOR_REFRESH_TOKEN` is optional: without it the access token is
   used as-is and expires after roughly a month. With it, the worker seeds both
   tokens into Supabase Vault on first use and rotates the pair itself (see
   [Creator token rotation](#creator-token-rotation)). Apply
   `20261009170000_patreon_creator_token_refresh.sql` before setting it. The
   refresh exchange uses the existing `PATREON_CLIENT_ID` and
   `PATREON_CLIENT_SECRET`.
4. Deploy the website administrator change (which clears grant ownership on a
   manual edit) before enabling role sync. Verify the [hosting deployment
   receipt](supabase-hosting-deployment.md) for `patreon-roles` with
   `verify_jwt = false`. Its signature/scheduler authentication
   replaces gateway JWT checks. Register `members:create`, `members:update`,
   `members:delete`, `members:pledge:create`, `members:pledge:update` and
   `members:pledge:delete` on the existing client, targeting
   `https://<project-ref>.supabase.co/functions/v1/patreon-roles`. Reuse the exact
   webhook registration on subsequent deployments.
5. Enable `pg_cron`, `pg_net` and Supabase Vault as needed. Store the canonical
   `https://<20-letter-project-ref>.supabase.co/functions/v1/patreon-roles` URL as
   `patreon_roles_function_url` and the same independent `PATREON_SYNC_SECRET`
   value as `patreon_roles_sync_secret`. Custom domains, query strings and other
   destinations are rejected. The private dispatcher and its activation flag are
   operator-only; browser roles and `service_role` cannot invoke/configure it
   directly. Database triggers execute with their protected owner privileges.

   After deploying and validating the worker, replace the existing named cron
   job's unconditional HTTP command with the conditional dispatcher, and enable
   dispatch in the **same transaction**. Do not create a second scheduler. For a
   new installation, first make one authenticated worker call to pin the verified
   campaign and tier, then run this as the database operator:

   ```sql
   begin;
   select cron.schedule('patreon-website-roles', '*/5 * * * *',
     'select patreon_roles.dispatch();');
   update patreon_roles.sync_state set dispatch_enabled = true where singleton;
   select patreon_roles.dispatch();
   commit;
   ```

   Keep the named job active. Validate the returned `dispatch_request_id` against
   `net._http_response`, trigger a controlled link and signed real-member event,
   then prove that an idle dispatcher call returns null without an HTTP enqueue.
   A failed dispatch records only `dispatch_unavailable`; it never rolls back a
   successful OAuth link or logs Vault values. Correct configuration, then call
   the same dispatcher to retry.

6. With an authorized staging member, verify link → paid role grant → paid-through
   cancellation → expiry revocation, duplicate webhooks, relinking and a manual
   override. Confirm Supabase `auth.getUser()` and the rendered website role
   after session refresh; existing JWT claims last until refresh/expiry.

## Operations and rollback

Monitor scheduler failures, `dispatch_error`, expired `dispatch_until` without
worker progress, overdue finite `due_at`, linked-member `observed_at`,
`last_error` counts, discovery progress and lease expiry. Ignore `due_at = infinity`
for unlinked identities and distinguish `account_unmatched` from upstream failures.
Check aggregates without printing
membership rows, Auth metadata, tokens or Vault values. Inspect audit events to
separate integration grants/revocations from manual overrides.

The worker records the latest check in `patreon_roles.memberships.last_error`.
For example, `charge_pending`, `charge_missing` and `charge_other` distinguish
unsettled charges. `charge_not_reported` means Patreon returned null for both
charge status and date. A pending charge with a null date stays `charge_pending`
on every eligible tier. For unsettled charges with a supplied date, malformed
and future dates take precedence. `patreon_identity_changed` means the stored member and
current read disagree on the linked identity. `patron_former` and `patron_missing` identify completed
checks without active status. `member_not_found`, `rate_limited` and
`incomplete_page` describe provider reads. Only fixed codes are stored.
Unknown details fall back to the existing failure category. A successful
ordinary check clears the code. Check `last_check_started_at` and the current
link before interpreting it. The code cannot grant or withdraw access.

For linked reads that fail or do not qualify, the worker logs the first eight
characters of the internal account ID, one fixed reason and two booleans.
`activePatron` and `eligibleTier` report what the read confirmed. An invalid
or unavailable document cannot confirm either flag.
A missing eligible tier takes precedence over gift and trial flags. For an
unreported charge, `active_entitled` requires active status, an eligible tier,
a positive amount and explicit non-gift and non-trial flags. It does not
establish payment. The log does not change evidence or retry codes.

Release `20261228030000_patreon_check_reasons.sql` and
`20261228030100_validate_patreon_check_reasons.sql` as separate migrations through
the ControlPlane catalog before deploying `patreon-roles`. Earlier workers still work with
the expanded constraint. Never interpret authentication errors as cancellation.

### Creator token rotation

Patreon creator access tokens expire after roughly a month and every refresh
issues a new single-use refresh token, so function secrets alone cannot stay
current. When `PATREON_CREATOR_REFRESH_TOKEN` is set, the worker keeps the live
pair in Supabase Vault (`patreon_creator_access_token` and
`patreon_creator_refresh_token`) behind the service-role-only
`public.patreon_creator_token` RPC, tracked by the private
`patreon_roles.creator_token` singleton:

- First use seeds Vault from the two function secrets and, because the expiry is
  unknown, refreshes immediately. From then on the function secrets are stale
  bootstrap values; the Vault pair is authoritative.
- Each worker run reads the current token and refreshes it once it is within
  seven days of expiry. A `401` from Patreon triggers one refresh and one retry
  of the same request with its own deadline; any other failure remains a normal
  retry and never revokes a grant.
- Creator token requests happen only under the sync worker lease, so a single
  worker refreshes at a time. The store's generation is the write fence: a
  rotation that lost the race is reported and the newer token is adopted on the
  next read.
- Patreon consumes the refresh token during the exchange, so the worker writes
  the issued pair whenever the generation still matches, retries the write once,
  and re-reads the store before giving up. A write that still fails leaves a
  spent refresh token in Vault and needs the manual rotation below.
- Apply the migration before setting `PATREON_CREATOR_REFRESH_TOKEN`. With the
  secret set but the RPC missing, the function logs
  `Patreon creator token store request failed`, the first member read of each
  run fails and the run stops with `sync_incomplete` (`sync_unavailable` when
  only discovery was due); nothing is revoked, and the fixed access token keeps
  working once the secret is removed.

Monitor `generation`, `expires_at`, `refreshed_at` and `last_failure` on
`patreon_roles.creator_token` without printing Vault values. `rejected` means
Patreon refused the refresh token (revoked client, revoked token, or a pair
spent by a lost write); `unavailable` covers network, throttling and malformed
responses. Both leave the current access token in use until it expires.

To rotate manually after a revocation or client-secret change, set the new
`PATREON_CREATOR_ACCESS_TOKEN` and `PATREON_CREATOR_REFRESH_TOKEN` secrets,
redeploy `patreon-roles`, then run this as the database operator so the next
worker call re-seeds Vault from the new secrets:

```sql
select public.patreon_creator_token('reset', '{}');
```

Without a refresh token secret the function behaves as before: rotate an expired
or revoked access token through secret management and verify that sync resumes.

To disable sync, first set `dispatch_enabled = false` as the database operator,
then pause the one recovery scheduler and dedicated webhook/function entrypoint.
Disabling only cron no longer stops event-driven dispatch. Allow an existing
worker/HTTP request to finish before declaring it stopped. Leave
private tables, the link-change trigger and audit trail intact: relinking must
still withdraw a former integration grant. Existing membership grants otherwise
remain unchanged. Do not drop the schema or bulk-reset user roles as rollback;
removing outstanding grants requires checking each current ownership marker.

## Validation

`npm test` includes handler tests and PGlite integration tests applying the actual
account-linking migration before the new migrations. Coverage includes signature
verification, entitlement decisions, private-state permissions, upgrades with
existing links, membership grants and revocations, manual role preservation,
administrator edits clearing grant ownership, duplicate delivery, lease recovery,
pagination, relinking and stale-response rejection. Event tests include
link-to-grant without a cron tick, signed event wakeups, transactional rollback,
coalescing, priority, rolling request limits, continuation after an in-flight event,
unknown-link discovery, idle recovery, and private dispatcher permissions. PGlite
upgrade cases preserve deadlines for aged observations with queued linked/unlinked
events, active/abandoned worker claims and newly linked identities, then verify
the new schedule and role projection after successful reconciliation. PGlite
uses a transactional `pg_net` stub; it cannot prove the live extension's delivery
or concurrent PostgreSQL scheduling. Mocked upstream responses and PGlite do
not prove real Patreon billing behavior, PostgreSQL lock scheduling or production
deployment. Complete the staging checks above before activation.

References: [Patreon V2 API](https://docs.patreon.com/),
[Patreon cancellation](https://support.patreon.com/hc/en-us/articles/4407273239693-What-happens-when-I-cancel),
[Supabase function schedules](https://supabase.com/docs/guides/functions/schedule-functions),
[Supabase pg_net transaction semantics](https://supabase.com/docs/guides/database/extensions/pg_net).



See [combined locking and retry](membership-locking.md) for the required lock corrections, finite atomic manual role writer, sanitized worker/action contention and explicit Auth delete retry. Existing role policy remains independent; website roles never establish CP grants or override suspension. Pre-trigger Auth row waits are not universally bounded by100ms. This integration changes no live worker or scheduler settings.
