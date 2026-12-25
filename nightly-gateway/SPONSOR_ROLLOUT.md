# Nightly sponsorship release

The migration, shared seats, soft retirement and Discord OAuth fix are live. Keep both readers, the existing data and the setting `NIGHTLY_SOFT_RETIREMENT=enabled`. Do not replay the migration or enable an earlier issuer. Record UTC times, revisions, counts and outcomes only.

## Release order

ORCH gives a separate GO per step. The Coop orchestrator retargets and merges one reviewed, green draft at a time and verifies Cloudflare's automatic website build. For paired Edge deployments use **Release nightly access** on the current approved main SHA with `discord_seats_before=827`. Check first, then run a fresh `deploy` with `dry_run=false`. Confirm both deployed sources, versions, JWT settings and drain of the preceding versions. Keep main fixed during deployment.

1. **Website issuer (#583).** Verify one management link on `/nightly`. Old sponsor and login bookmarks must land on `/nightly/v2/sponsor`. Deploy both functions. The old `/sponsor/code` route is gone. To replace a leaked Discord code, link its original Discord account on the website before generating the replacement. Existing seats remain.
2. **Saved installers (#572).** Verify the website redirects and deploy both functions before switching the Worker. Deploy the Worker in `discord` mode. Save this version ID. Check that old devices can finish and the updated v1 polling route recognizes website devices. Verify CI exercised the unchanged Linux installer against migrated PostgreSQL with both code origins, existing seats and rollback.
3. **Website mode.** Deploy the same #572 Worker with `website`. Saved Linux and Windows payloads still request v1 sessions. New starts create v2 devices and get a tagged old link. Untagged links use Discord only for a live legacy session. No live match goes to website approval. In-flight polls keep their original reader.
4. **Current installers (#573).** Verify the Windows fixture. GitHub fallback copies change at merge. Deploy the Worker with `website`. Verify the served Linux and Windows payloads against their approved copies. Both use native v2 activation and polling.
5. **Cleanup (#574).** Verify the website and deploy the Worker with `website`. Confirm old gateway sponsor bookmarks go directly to website management. Keep legacy seat redemption and the saved installer routes.

For Worker releases use the approved checkout and existing Wrangler login. Set `MODE` to the value in the step.

```sh
npm run gateway:check
npm run gateway:dry-run
git diff --exit-code -- nightly-gateway/public
npx --yes wrangler@4.40.2 deploy --config nightly-gateway/wrangler.jsonc --var "NIGHTLY_DEVICE_FLOW:$MODE"
npx --yes wrangler@4.40.2 deployments list --config nightly-gateway/wrangler.jsonc
```

## Watch each step for 15 minutes

Start at confirmed publication. Check Worker and Edge logs by version, route and status. Count session starts (201), approvals, claims, downloads issued (200 on token), refusals by reason and 5xx. Pending polls (428) are normal. An untagged link may get `400 expired` from legacy OAuth start before website approval. A pending row alone gives no refusal reason. Successful bot fallback is not logged separately.

Compare active seats and codes before and after with the approved read-only `qro.mjs` on the website project. Explain changes from observed claims, withdrawals or replacements. Never export raw events, identities, hashes or codes.

```sql
select now() as observed_utc,
 (select count(*) from nightly_gateway.sponsorships where revoked_at is null) as discord_seats,
 (select count(*) from nightly_gateway.supporter_grants where sponsor_code_hash is not null and revoked_at is null and code_retired_at is null) as discord_codes,
 (select count(*) from nightly_gateway_v2.sponsorships where revoked_at is null) as website_seats,
 (select count(*) from nightly_gateway_v2.sponsor_codes where revoked_at is null) as website_codes
```

After 15 minutes proceed to the next GO if publication is verified and there is no wrongful refusal, unexplained 5xx or unexplained loss of seats or codes. Report low or zero traffic honestly. Neither a minimum sample nor an organic claim is required.

## Recovery

Stop immediately on a failed check. Before switching, stay in Discord mode and correct forward. After switching, redeploy the compatible Worker with `MODE=discord`. Keep gateway v13's OAuth fix or newer, the website-only issuer and the #572 poll reader. Never roll back to v12 or remove website polling. Verify the deployment and watch for another 15 minutes.

The switch affects only new v1 starts. In Discord rollback mode, users of saved v1 installers must link the Discord account they sign in with to the website account that holds their website-only seat. Native v2 payloads and GitHub copies still use the website. If those fail, restore the compatible #572 Worker assets and correct the GitHub copies through review. Existing sessions and issued downloads keep their normal lifetimes.

For a confirmed mistaken withdrawal, pause retirement and verify current eligibility and original ownership privately. Obtain separate incident approval for Garrett or the confirmed Supabase release owner. Compare the pre-event backup and current rows by original owner, friend, source, claim generation, code hash and exact withdrawal time. Under the same ordered identity locks as the gateway, use a transaction to clear `revoked_at` by UPDATE only on the matching original grant, seats and website code. Clear `code_retired_at` only for a Discord code that was current immediately before this withdrawal and has no replacement. Require unchanged claim IDs, hashes, timestamps and expected row counts. If any row has been reused, intentionally removed or replaced, or evidence is uncertain, roll back and escalate. Never restore an entire database over live data or revive download or login credentials. Verify counts and fresh approval before resuming retirement.
