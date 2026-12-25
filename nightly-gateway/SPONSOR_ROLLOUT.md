# Nightly sponsorship release

ORCH records a separate GO and UTC start for every merge and live stage. No live step before the rollout and recovery point are confirmed. Record only revisions, aggregate counts and outcomes. Keep identities, codes, credentials, request bodies and query strings out of evidence.

## Ownership and preflight

- The Coop orchestrator uses the existing ShoT-UPfps GitHub login to retarget, check and merge one draft at a time. Cloudflare publishes the website from main automatically. Verify that build after every merge.
- The Coop orchestrator handles the nightly Worker with Andrew’s existing Wrangler OAuth profile on Garrett’s Cloudflare account. Use the account specified in `nightly-gateway/wrangler.jsonc`. Read-only `wrangler whoami` and `wrangler deployments list --config nightly-gateway/wrangler.jsonc` confirmed that account, script write scope and deployment history. No deploy was attempted.
- ORCH coordinates the manual **Release nightly access** workflow (#575) with the Coop orchestrator. Use GitHub Actions on main with the existing Supabase management credential. The hosting deployment workflow excludes the nightly functions. Each dispatch must match the full approved current main SHA. Keep main at that SHA for the entire migration and both function deployments. All writes require a separate GO and `dry_run=false`.
- The local management profile is read-only. A successful dry run proves read access only. If the Actions login lacks permission or the API is unavailable, stop and have ORCH arrange Garrett’s existing Supabase access. Never transfer a credential. The project shares a migration ledger with ControlPlane. Do not push the entire repository or repair shared history.

- ORCH records the recovery timestamp, counts and read-only observations using the approved project access below.

Use the verified project and an approved checkout. Keep the previous Worker version ID and installer assets. Prepare from the approved main revision after each merge. Treat migration and the two function deploys as one uninterrupted change. Leave the Worker on `discord` and `NIGHTLY_SOFT_RETIREMENT` unset or paused until their separate gates. Never deploy an intermediate #569 reader. Budget 2–3 hours after approval with adequate traffic, plus CI and any holds. Low traffic can push the switch to another day.

## Before traffic changes

1. **CI and recovery point, 2–5 minutes excluding queue time.** Require the PostgreSQL concurrency step and eight successful saved Linux installs in Verify on the final stack. Require the Windows 5.1 fixture on #573. In an isolated GitHub runner the Linux check compares the public script to the canonical script at pre-cutover main `76899b1cd1dd88cfd261792fb65b0cc9b43c9148`. It installs a synthetic client via local HTTPS with a seeded Discord seat and a current Discord code on each of original, updated Discord, website, and Discord again. Auth and payment providers, browser approval and artifact storage use fixtures. Windows runs mocked device flows separately. Neither job approves a live device.

   ORCH checks the latest project recovery point in Supabase. Record PITR coverage if enabled, otherwise the UTC timestamp of the latest completed daily backup. At preflight PITR was off and the latest completed backup was 2026-12-24 09:35:19 UTC. Recheck before release and use the Dec 25 daily backup expected around 09:35 UTC if completed. Stop if neither recovery method is available. Capture the baseline traffic and counts below. Have both functions and the stage 4 approval decision ready before taking locks.

2. **Workflow and website compatibility, 2–5 minutes per build plus observation.** Merge #575 first. The Coop orchestrator then merges #568–571 in order with a separate GO for each. The first `migrate` dry run is possible only after #568 puts the SQL on main. Dispatch on the approved full SHA with `dry_run=true` and verify the four counts and six zero schema counts. Verify the compatible #571 website decoder and both sign-in routes before DDL. If the website fails, restore the prior build and hold. Observe for 15 minutes.

3. **Migration and both functions in Discord mode, 3–8 minutes plus observation.** On the approved #571-or-later full SHA, dispatch `migrate` and `deploy` with `dry_run=true` first. Capture before counts and current active versions. Require approval for the paired migration and deployment before starting. Use these steps.

   1. Dispatch `migrate` with `dry_run=false`. It verifies the project and pinned SHA-256 of `20261225061000_nightly_gateway_sponsor_reservations.sql` from that commit. It requires the ledger name and schema markers to be absent. The Management API receives exactly this file once, including its transaction and one-second lock timeout. Website seats, website codes, Discord seats and Discord grants lock in that order through commit.
   2. Require unchanged counts and one ledger entry named `nightly_gateway_sponsor_reservations`. **The API can assign a different timestamp from the file version.** Confirm six columns, four enabled delete guards, one guard function, and both private tables. On timeout, ambiguous response or mismatch, never retry the write. Read the workflow’s post-call counts, check the ledger and actual schema independently, then stop for ORCH. Do not assume a failed response implies rollback.
   3. Within minutes dispatch `deploy` with `dry_run=false` at the same SHA. Verify both active versions, unchanged JWT settings and #570's locked payment recheck in both. Inspect in-flight sign-ins and credential issue through the aggregates. Leave replacement, removal and withdrawal disabled. Existing claims stay open.

   Repeat counts after both deploys. On partial deploy finish the compatible pair promptly and hold further changes. Reconcile unexpected changes against live claims. Keep retirement paused, correct forward and leave the schema intact. Never roll back to a reader that ignores retirements or private keys. Observe for 15 minutes.

4. **Restore sponsor management in Discord mode, 2–5 minutes plus observation.** Target less than 45 minutes from stage 3. Require both functions at #571 or later, the #570 payment recheck confirmed in each, zero requests to old revisions for a full platform maximum request lifetime, and 15 minutes of observation after deployment. With no unresolved regression and a separate GO from ORCH, dispatch `retirement` with `retirement=enabled` and `dry_run=false`. Confirm both functions see it. Monitor counts and errors for 15 minutes. From here on, roll functions forward only. If needed dispatch the same action with `retirement=paused` temporarily to stop withdrawal, removal and rotation. Claims remain open. Escalate a delayed drain or approval to ORCH before the 45-minute target. Never enable retirement on overlapping readers.

   During the gap, new handlers return 503 on code replacement and removal. The website says “Your memberships could not be checked right now. Try again in a few minutes.” The old Discord forms show “Access could not be verified. Run the installer again.” Advise sponsors to retry the action after stage 4. No reinstall is needed. Escalate any reported leaked code immediately. #574 removes those old forms.

5. **Saved sessions on Discord, 5–10 minutes plus observation.** Merge #572 only with GO. The Coop orchestrator verifies the tagged activation redirect. Dispatch `deploy` on the approved #572 main SHA for both functions and verify the new poll reader has fully replaced its predecessor. The Coop orchestrator runs the following from #572. This version retains the old installer files.

   ```sh
   npm run gateway:check
   npm run gateway:dry-run
   git diff --exit-code -- nightly-gateway/public
   npx --yes wrangler@4.40.2 deploy --config nightly-gateway/wrangler.jsonc --var NIGHTLY_DEVICE_FLOW:discord
   npx --yes wrangler@4.40.2 deployments list --config nightly-gateway/wrangler.jsonc
   ```

   Save this compatible Discord deployment ID. Check logs for new v1 sessions and functioning polls. If routing fails, keep Discord mode and both readers, correct the Worker or website redirect and repeat. Observe for 15 minutes. Hold here until the traffic gate passes.

## Later changes

6. **Website mode, 2–5 minutes plus observation.** After a separate GO the Coop orchestrator repeats the #572 deploy with `--var NIGHTLY_DEVICE_FLOW:website`. Confirm the version and that saved v1 starts now reach the v2 function. Tagged links and pending polls keep their original destination. On a stop signal revert new starts to Discord immediately as described below. Observe for 15 minutes before merging scripts.

7. **Publish scripts, 5–10 minutes plus observation.** Merge #573 only after GO. Raw GitHub fallback changes at merge. Repeat the Worker checks and deploy from #573 in website mode. Check served payload digests against the approved assets and watch v2 sign-ins and download issues. For rollback restore the #572 Discord Worker and asset bundle and arrange a reviewed fallback correction on main. Cached v2 scripts still use the website. Observe for 15 minutes.

8. **One portal, 5–10 minutes plus observation.** Merge #574 with GO. Verify website publication, the single management link and old bookmark redirects. Repeat Worker checks and deploy from #574 in website mode. Dispatch `deploy` on the approved #574 main SHA to retire the legacy issuer. Check both active functions and confirm previous versions have drained. Hold and correct a broken redirect or portal forward. Keep one issuer and both readers. Observe for 15 minutes.

## Read-only evidence and decision rules

For production SQL ORCH uses only `node "$QRO" "$SELECT" 1600 --project "$PROJECT_REF"`, with QRO pointing to the approved qro.mjs. Run the following unchanged before and after DDL and after deployment. Record all values with UTC. The prior Dec 24 CT observation was 827 Discord seats, 419 Discord code hashes, 9 website seats and 9 website codes. Immediate before and after counts are pending. After DDL also repeat with `revoked_at is null` on each table and `code_retired_at is null` on the grant count. A stored hash alone does not establish eligibility.

```sql
select now() as observed_utc,
 (select count(*) from nightly_gateway.sponsorships) as discord_seats,
 (select count(*) from nightly_gateway.supporter_grants where sponsor_code_hash is not null) as discord_codes,
 (select count(*) from nightly_gateway_v2.sponsorships) as website_seats,
 (select count(*) from nightly_gateway_v2.sponsor_codes) as website_codes
```

Watch each stage from its UTC start for at least 15 minutes. Use read-only, time-filtered Edge and Worker analytics, split by function version, path and status. Compare with the same UTC interval on each of the previous three days. Record started sessions (201), approved devices (approved or consumed), refused devices (denied or declined), waiting devices and downloads issued (consumed, one credential per device). Use the following cohort check, substituting the actual UTC start epoch for `START_EPOCH`. Repeat with the same starting point 10 minutes after the interval closes so the last device can finish.

```sql
select flow,count(*) started,
 count(*) filter(where status in ('approved','consumed')) approved,
 count(*) filter(where status in ('denied','declined')) refused,
 count(*) filter(where status in ('pending','awaiting-sponsor')) waiting,
 count(*) filter(where status='consumed') issued
from (
 select 'discord' flow,status,created_at from nightly_gateway.device_sessions
 union all select 'website',status,created_at from nightly_gateway_v2.device_sessions
) d
where created_at >= START_EPOCH and created_at < START_EPOCH + 900
group by flow
```

Group the structured `nightly_gateway_request_failed` and `nightly_gateway_v2_request_failed` events by route and error code. Separate access denied, role/funding required, invalid sponsor code, full pool, already sponsored, expired, provider unavailable and internal errors. Exclude expected 428 pending polls. Count 503s separately from refusals. Repeated requests are not unique users. Failed approvals can leave a device waiting, so never infer a refusal reason from a database status alone. No raw log exports. Historical v2 rows may already be purged. Use retained 201 start and 200 token counts in logs for matched intervals, and mark missing approval or refusal data unavailable. Never treat missing history as zero.

- **Traffic gate for the website switch and later stages.** Advance only with at least 5 matured starts and 3 issued downloads on the affected flow, no unexplained failures and no stop signal. Sum adjacent 15-minute windows as needed and compare like-for-like prior windows. With fewer observations report “insufficient traffic” and hold the next step, especially the website switch. This minimum does not delay stage 4 after the drain, timed observation and separate GO. If a matched baseline is missing, record the gap and require explicit release-owner assessment before proceeding.
- **Hold immediately** on an unexplained seat or code count drop, any confirmed loss of valid access or an unverified deployment. Pause retirement if active. Before the switch stay on Discord and correct forward.
- **Return new starts to Discord** on one confirmed regression for a valid seat/code, two failed session starts or token issues from separate attempts within five minutes due to gateway 5xx, zero issues after three approvals have had time to poll, or a drop of at least 30 percentage points in issued/started with at least five matured starts in both current and historical samples. A normal decline or a repeated poll alone is insufficient. Investigate a shared dependency outage even if both modes fail.
- **Rollback timing.** The Coop orchestrator redeploys the compatible checkout with `--var NIGHTLY_DEVICE_FLOW:discord`, or restores the saved #572 Discord version and assets using `npx --yes wrangler@4.40.2 rollback "$DISCORD_VERSION" --config nightly-gateway/wrangler.jsonc`. Target 1–3 minutes from decision to observed routing, not a propagation guarantee. Confirm deployment ID and the first new v1 start in Edge logs. Existing sessions, links and downloads keep their own routes and lifetimes. Observe another 15 minutes and record the actual delay.

## Accepted limits and recovery

- If a sponsor lapses while versions overlap, a previously issued credential can survive until its normal one-hour expiry. A refused legacy delete can require retry, and an in-flight installer can require restart.
- An old reader can admit multiple extra seats, including two above ten. Preserve them and block fresh admissions until the shared total falls below ten.
- A Discord role restored between the last lookup and withdrawal may require an authorized manual restoration as described below.
- A removal form left open can remove a renewed seat for the same original friend ID. Reload the portal before removing a friend.
- After rollback a saved v1 payload needs a linked Discord to prove a website-only seat. Saved launchers fetch current payloads and still need website sign-in while those payloads use v2.

For a confirmed mistaken withdrawal, pause retirement and verify current eligibility and original ownership privately. Obtain separate incident approval for Garrett or the confirmed Supabase release owner. Compare the pre-event backup and current rows by original owner, friend, source, claim generation, code hash and exact withdrawal time. Under the same ordered identity locks as the gateway, use a transaction to clear `revoked_at` by UPDATE only on the matching original grant, seats and website code. Clear `code_retired_at` only for a Discord code that was current immediately before this withdrawal and has no replacement. Require unchanged claim IDs, hashes, timestamps and expected row counts. If any row has been reused, intentionally removed or replaced, or evidence is uncertain, roll back and escalate. Never restore an entire database over live data or revive download or login credentials. Verify counts and fresh approval before resuming retirement.
