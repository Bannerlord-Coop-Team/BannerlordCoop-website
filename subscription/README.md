# Character editors (bannerlordcoop.com/subscription)

This folder is a separate Next.js app and Cloudflare Worker (`bannerlordcoop-subscription`) inside the website repository, like `nightly-gateway/`. It has its own `package.json`, so run every command below from this folder (or `npm --prefix subscription ...` from the repo root). The website's own typecheck, lint and unit tests skip it; CI checks it in the "Character editors (subscription/)" job.

A Next.js App Router application, served at https://bannerlordcoop.com/subscription from a Cloudflare Worker. Patreon supporters sign in with their bannerlordcoop.com account, build NPC, Wanderer or Lord XML in the browser, and submit it as a reviewable GitHub pull request.

## How access works

1. The player signs in on bannerlordcoop.com and links Patreon on their account page. The website's Supabase session cookie (`Path=/`) also reaches `/subscription`.
2. [`proxy.ts`](proxy.ts) refreshes that session when it is close to expiry, the same way the website's own middleware does, and keeps the cookie shared with the website.
3. [`lib/website-auth.ts`](lib/website-auth.ts) validates the session with Supabase Auth (`getUser`), checks `website_session_context` (admin "view as user" sessions are refused), and calls the website's `website-account` Edge Function with `{"operation":"patreon-entitlement"}`, authorized by the player's own access token. No shared secret is involved.
4. [`lib/auth.ts`](lib/auth.ts) requires a linked, `qualifying` membership whose `validUntil` is in the future, and a tier that opens at least one editor. It finds the D1 row by Patreon user ID, so claims and character IDs recorded before this sign-in method still apply. It creates, reactivates or updates the row's tier when needed, which also re-opens previously disabled characters.
5. Every page render and submission repeats this check, so a lapsed or downgraded membership loses access on its next request.

| Editor | Patreon tiers |
| --- | --- |
| NPC | Veteran (`28995946`), Elite (`28995952`), Noble (`28995955`) |
| Wanderer | Elite, Noble |
| Lord | Noble |

The `PATREON_*_EDITOR_TIER_IDS` variables override these defaults. Boosty and Afdian are not supported for now. Their imported rows stay in D1 as history and open no editor.

It relies on the website's `patreon-entitlement` operation in `supabase/functions/_shared/website-account.ts`, which ships with `supabase functions deploy website-account`. Until it is deployed, signed-in players see "Membership check is unavailable".

An active membership can create one pull request per editor available to its tier. Each submission atomically changes that editor's claim flag from `false` to `true` before contacting GitHub, so simultaneous requests cannot both proceed. A failed GitHub submission releases the claim for a retry.

## No lapse handling (for now)

There is no scheduled job. Submitted characters stay in the game when their owner's membership lapses; a lapsed player only loses the editors, because every request rechecks the membership live. The code that opens disable PRs (`lib/*-disable.ts`, driven by `applySubscriptionEvent` with an inactive event) is kept, so a lapse sync can be added back later.

## Hosting

The app runs on Cloudflare Workers through the [OpenNext Cloudflare adapter](https://opennext.js.org/cloudflare):

- Worker `bannerlordcoop-subscription` on the account that owns the `bannerlordcoop.com` zone, configured in [`wrangler.jsonc`](wrangler.jsonc).
- Zone routes `bannerlordcoop.com/subscription` and `bannerlordcoop.com/subscription/*`. Every other path stays with the site's own Worker. Next.js `basePath` is `/subscription` ([`lib/base-path.ts`](lib/base-path.ts)).
- D1 database `bannerlordcoop-subscriptions`, bound as `DB`, with the schema in [`migrations/`](migrations).

## Local setup

Prerequisites: Node.js 22, Wrangler access to the Cloudflare account, and a GitHub fine-grained token for the target repository.

```powershell
Copy-Item .env.example .env.local
npm install
npm run db:migrate:local
npm run dev
```

Open `http://localhost:3000/subscription`. `next dev` uses a local D1 database through Wrangler. `npm run preview` builds the Worker and runs it locally in workerd.

Fill `.env.local` with real values. Never place `GITHUB_PAT` in a `NEXT_PUBLIC_` variable.

Sign-in reads the bannerlordcoop.com session cookie, which a browser only sends to `bannerlordcoop.com`. Locally you are therefore signed out unless you copy an `sb-wfvqnijwuyqjibhlcrhz-auth-token` cookie to `localhost` yourself.

In the target GitHub repository, enable **Settings -> General -> Pull Requests -> Allow auto-merge**. The token owner must have write access to the repository. Every PR created by the app uses GitHub's `MERGE` auto-merge method and is reported as successful only after auto-merge is enabled; required reviews and status checks still have to pass before GitHub merges it.

## Database (Cloudflare D1)

The schema is in [`migrations/0001_user_subscriptions.sql`](migrations/0001_user_subscriptions.sql). Apply it with:

```powershell
npm run db:migrate:remote
```

D1 is SQLite: booleans are stored as `0`/`1` and timestamps as ISO-8601 UTC text. The application generates each row's UUID `id`, because subscriber-derived NPC, Wanderer, and Lord IDs are built from it.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text` | primary key, UUID generated by the app |
| `platform` | `text` | `patreon` for every row the app writes now; `afdian` and `boosty` rows are imported history and open no editor |
| `subscriber_email` | `text` | normalized email from the website account or Patreon, or `no email`; informational only |
| `subscriber_id` | `text` | Patreon user ID (the link between a website account and its row) |
| `is_active` | `integer` (0/1) | defaults to `1` |
| `has_claimed_npc_editor` | `integer` (0/1) | becomes `true` after the NPC submission succeeds |
| `has_claimed_wanderer_editor` | `integer` (0/1) | becomes `true` after the Wanderer submission succeeds |
| `has_claimed_lord_editor` | `integer` (0/1) | becomes `true` after the Lord submission succeeds |
| `npc_disable_pr_url` | `text` | disable PR URL, or `null` if none was needed |
| `npc_disable_processed_at` | `text` (ISO time) | set after the disable PR is opened or the NPC is already disabled |
| `npc_enable_pr_url` | `text` | reactivation PR URL, or `null` if the NPC was already enabled |
| `npc_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the NPC is already enabled |
| `wanderer_disable_pr_url` | `text` | disable PR URL, or `null` if the Wanderer was already disabled |
| `wanderer_disable_processed_at` | `text` (ISO time) | set after the disable PR is opened or the Wanderer is already disabled |
| `wanderer_enable_pr_url` | `text` | reactivation PR URL, or `null` if the Wanderer was already enabled |
| `wanderer_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the Wanderer is already enabled |
| `lord_disable_pr_url` | `text` | disable PR URL, or `null` if the Lord was already disabled |
| `lord_disable_processed_at` | `text` (ISO time) | set after the disable PR is opened or the Lord is already disabled |
| `lord_enable_pr_url` | `text` | reactivation PR URL, or `null` if the Lord was already enabled |
| `lord_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the Lord is already enabled |
| `tier_id` | `text` | highest editor-opening Patreon tier ID |
| `tier_title` | `text` | current provider tier title, when supplied |
| `amount_sub` | `real` | current monthly amount in the provider's billing currency; `null` when unavailable or inactive |
| `afdian_access_sent_at` | `text` (ISO time) | historical; no longer written |
| `created_at` | `text` | defaults to the current UTC time |

`amount_sub` is informational, kept from the imported data, and never grants editor access. Sign-in leaves it unchanged.

The migration also adds a unique provider-identity index so each Patreon member has one row. Only the Worker's `DB` binding can reach the database; there is no browser or public access.

## GitHub pull requests

Use a fine-grained token scoped to only the target repository with:

- **Contents: Read and write**
- **Pull requests: Read and write**

The defaults target BannerlordCoop's `development` branch and
`deploy/ModuleData/coop_fixed_town_npcs.xml`; override them with `GITHUB_BASE_BRANCH` and
`GITHUB_XML_PATH` only when testing against another branch or roster.

For each valid submission, the API:

1. reads `refs/heads/GITHUB_BASE_BRANCH` and the roster at that exact commit;
2. validates that the roster has an `NPCCharacters` root and does not already contain the submitted NPC ID;
3. inserts the generated `NPCCharacter` before the roster's closing tag;
4. creates `update-<subscriber-reference>-<timestamp>` at the base SHA;
5. commits the merged roster to `GITHUB_XML_PATH` using the existing file SHA;
6. opens a pull request into the base branch; and
7. deletes the new branch if committing or PR creation fails.

When a claimed NPC's subscription becomes inactive, the app derives the same NPC ID from the subscription row, reads the current base roster, and changes only that NPC's `coop_enabled` value to `false`. It uses a deterministic `disable-<subscriber-reference>-<base-sha>` branch and reuses an existing open PR, so duplicate deliveries do not intentionally create duplicates. When the member's Patreon membership is current again (at sign-in), the shared activation path creates the symmetric `enable-<subscriber-reference>-<base-sha>` PR and changes only `coop_enabled` back to `true`.

Each state change stores its PR URL and completion time and clears the previous state-change tracking, allowing later lapse/reactivation cycles to run again. If the opposite PR is still open and unmerged when the subscription changes state, the app closes it first; if the base roster is already in the requested state, it records completion without creating an empty PR. GitHub failures remain pending and retry at the member's next sign-in. The claim flags are never reset.

Repository CI should still validate the XML against your project's real XSD or business rules before merge. This app enforces size, well-formedness, the fixed-town `NPCCharacter` shape and defaults, no DTD/entities, a subscriber-derived NPC ID, and a server-controlled roster path, but no project-specific XSD was supplied.

## Verification

```powershell
npm test
npm run typecheck
npm run lint
npm run build
npm run preview
```

## Cloudflare deployment

One-time setup, from this repository with Wrangler logged in to the account that owns `bannerlordcoop.com` (`npx wrangler login`):

1. Create the database and put its ID in `wrangler.jsonc` (`d1_databases[0].database_id`): `npx wrangler d1 create bannerlordcoop-subscriptions`.
2. Apply the schema: `npm run db:migrate:remote`.
3. Add the secrets `GITHUB_PAT`, `GITHUB_OWNER` and `GITHUB_REPO` (type Secret, so a deploy keeps them) with `npx wrangler secret put NAME`, or in the dashboard under the Worker's **Settings -> Variables and Secrets**.
4. Deploy: `npm run deploy`. This builds with OpenNext and deploys the Worker and its routes.

Later deploys only need `npm run deploy`, plus `npm run db:migrate:remote` when a new migration is added. Secrets left over from the old setup (`PATREON_CAMPAIGN_ID`, `PATREON_CREATOR_ACCESS_TOKEN`, `SESSION_SECRET`, `CRON_SECRET`, `WEBHOOK_SECRET`, `PATREON_WEBHOOK_SECRET`, `BOOSTY_*`, `AFDIAN_*`) are no longer read and can be deleted from the Worker. The old Patreon webhook is gone, so remove it from the Patreon client too.
