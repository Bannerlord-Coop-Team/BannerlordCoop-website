# Supabase managed-hosting API deployment

Cloudflare website builds do not deploy Supabase functions. A successful website
build alone does not establish API availability. In October 2026, the website
and control plane accepted the expanded mod configuration, but the older
`my-servers` bundle rejected it, hiding save metadata and configuration controls.

`.github/workflows/deploy-hosting-functions.yml` tests the hosting API contracts
on relevant pull requests and deploys affected APIs on pushes to main. Manual
dispatch is restricted to main and checks every listed function. Configure the encrypted
GitHub Actions secret `SUPABASE_ACCESS_TOKEN` with a Supabase management access
token authorized to deploy to project `wfvqnijwuyqjibhlcrhz`. A service-role key
or database password is not a management token. Never print or commit the token.

The explicit deployment scope is:

| Function | Gateway JWT verification |
| --- | --- |
| `my-servers` | Required |
| `control-plane-admin` | Required |
| `public-servers` | Disabled for the existing read-only public directory |
| `subscription-grace-alert` | Disabled, checks its scheduler secret |
| `patreon-roles` | Disabled, checks the scheduler secret or webhook signature |
| `patreon-start`, `patreon-complete` | Disabled, verify the Supabase user in the handler |
| `patreon-callback` | Disabled, validates the OAuth state and cookie |
| `patreon-lapse-alert` | Disabled, checks its scheduler secret |

Other functions, schedules, database migrations, runtime secrets and control-plane
or runner deployments remain outside this workflow. Complete any required
commissioning before merging a function that depends on it.

A separate main-only audit runs after the deploy job, including a failed or
skipped deploy. If the read-only credential is absent, the workflow warns and
skips the audit. With that credential, it reports functions outside main and fails
for missing tracked functions, a different entry point, source drift or a JWT
mismatch. It compares every file Supabase returns and permits omitted modules
only when the website references them exclusively through type-only imports.
The audit limits each response to 8 MiB, each source to 1 MiB and each bundle to
100 source files. It checks at most 100 functions within a four-minute budget
and limits each request to 15 seconds.

Configure the GitHub Actions secret `SUPABASE_EDGE_READ_TOKEN` with a separate
credential restricted to `edge_functions_read` on the production project.
The audit makes only Management API GET requests, and requires this credential
independently of the deployment token.

The audit also tracks the captured legacy functions. Direct callers can still use
`admin-servers`, and the website's current admin flows use `control-plane-admin`.
The homepage calls `network-stats-cached`, and an existing database schedule
calls `sync-platform-statistics`. The three functions stay outside automatic
deployment. The two captured statistics entry points use Deno globals and stay
outside the website's Node TypeScript program. The audit compares their source
with the versions running on Supabase.

The workflow uses the pinned Supabase CLI 2.120.0 and `--use-api` for both
deployment and download; it does not launch Docker. Deployment runs are serialized
and an active run is never cancelled by a newer commit. Every run keeps its own
checked-out source SHA.

The source check follows relative imports and re-exports, including transitive
shared dependencies. It includes type-only dependencies except for `patreon-roles`,
whose downloaded bundle omits the type-only Boosty policy. The independent audit
checks any type-only files returned by Supabase. Every run compares every listed
function with live source, so skipped commits cannot hide an undeployed change.
A shared configuration change therefore redeploys every importing API.
Only the role worker may import both `node:crypto` and `node:buffer`. The Patreon
lapse report also uses `node:crypto`.
Unsupported external/dynamic imports, runtime/import-map configuration, and
authentication policy changes fail closed until the recipe is updated.

Before each write, the workflow downloads the live source and checks active state,
JWT policy, and the complete source graph against the checkout. Already-current
functions are not redeployed. After a write, the same checks run again. A lost
deployment response is reconciled through the uploaded source once, without
launching a competing retry. Failed or unconfirmed verification fails the run;
it never claims deployment completion or automatically rolls back.

The read-only smoke checks confirm that protected APIs reject requests without
authentication and that the public directory returns a valid success envelope.
The Patreon checks require HTTP 405 for a deliberately unsupported method,
POST for the callback and GET for the others. This avoids starting OAuth, a
membership read or an email delivery. Verify scheduled sync and individual
allowance changes separately after a membership policy rollout.
The job summary and `supabase-hosting-deployment.json` artifact record the source
commit, per-function digest, deployed version, JWT policy, and smoke result.
Partial failures retain the verified entries and mark the overall receipt failed.
They contain no user records, configuration values, tokens, or private save data.

## Local validation and incident checks

```sh
npm run test:supabase:deployment
node scripts/deploy-hosting-functions.mjs plan
```

These read-only commands verify the deployment-managed functions or audit every
website Edge function. The first uses the pinned CLI and the deployment token.
The second uses `SUPABASE_EDGE_READ_TOKEN` and the Management API directly:

```sh
node scripts/deploy-hosting-functions.mjs verify
node scripts/deploy-hosting-functions.mjs audit
```

The `deploy` command refuses to run outside the main GitHub workflow. Ordinary
recovery should use a main workflow dispatch, reconcile its receipt, and preserve
the existing function secrets and authentication policy. Do not use `--prune`,
`--no-verify-jwt`, or schema pushes to force a deployment through.

## Release order and evidence

Deploy required schema and control-plane support before merging an API change
that depends on them. Cloudflare and GitHub currently start independently on main;
these changes do not make the website/API rollout atomic. Follow both the
Cloudflare website deployment and **Deploy Supabase hosting APIs** through
completion for the same release before reporting it successful. Keep API changes
compatible with the preceding website during that interval.

Contract tests and source verification do not prove owner-specific runner reads
or writes. After a save/config contract rollout, use a legitimately authenticated
owner or the audited administrator impersonation flow to open Save & config,
confirm the selected campaign and loaded runner settings, then exit impersonation.
Do not import, export, save settings, restart, or start a game merely to verify
these reads. The October repair was checked on the affected production owner page.
