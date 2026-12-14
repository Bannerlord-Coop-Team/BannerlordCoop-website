# Character editors (bannerlordcoop.com/subscription)

This folder is a separate Next.js app and Cloudflare Worker (`bannerlordcoop-subscription`) inside the website repository, like `nightly-gateway/`. It has its own `package.json`, so run every command below from this folder (or `npm --prefix subscription ...` from the repo root). The website's own typecheck, lint and unit tests skip it; CI checks it in the "Character editors (subscription/)" job.

A Next.js App Router application, served at https://bannerlordcoop.com/subscription from a Cloudflare Worker. Patreon supporters sign in with their bannerlordcoop.com account, build NPC, Wanderer or Lord XML in the browser, and submit it as a reviewable GitHub pull request.

## How access works

1. The player signs in on bannerlordcoop.com and links Patreon on their account page. The website's Supabase session cookie (`Path=/`) also reaches `/subscription`.
2. [`proxy.ts`](proxy.ts) refreshes that session when it is close to expiry, the same way the website's own middleware does, and keeps the cookie shared with the website.
3. [`lib/website-auth.ts`](lib/website-auth.ts) validates the session with Supabase Auth (`getUser`) and calls the website's `website-account` Edge Function with `{"operation":"patreon-entitlement"}`, authorized by the player's own access token. No shared secret is involved. The Edge Function refuses admin "view as user" sessions with `403 impersonation_refused`, which the app shows as a refusal. [`lib/patreon-entitlement.ts`](lib/patreon-entitlement.ts) parses the answer; the shared fixtures `supabase/functions/_shared/patreon-entitlement.v1.json` (200) and `patreon-entitlement-refused.v1.json` (403) pin both sides of the contract.
4. [`lib/auth.ts`](lib/auth.ts) requires a linked, `qualifying` membership whose `validUntil` is in the future, and a tier that opens at least one editor. The editor tier comes from the live entitlement on every request and is never stored. The app finds the D1 row by Patreon user ID, so claims and character IDs recorded before this sign-in method still apply. The editor page and the submit route find or create that row; the landing page needs only the access decision and never touches D1.
5. Every page render and submission repeats this check, so a lapsed or downgraded membership loses access on its next request.

The entitlement response is pinned by a shared contract file, `supabase/functions/_shared/patreon-entitlement.v1.json`, which both the website's tests and this app's tests read.

Veteran opens the NPC editor, Elite adds the Wanderer editor and Noble adds the Lord editor. The tier IDs and this mapping are defined once in [`lib/editor-access.ts`](lib/editor-access.ts) (`PATREON_EDITOR_TIERS`); the landing page builds its tier list from the same table. Boosty and Afdian are not supported for now. Their imported rows stay in D1 as history and open no editor.

It relies on the website's `patreon-entitlement` operation in `supabase/functions/_shared/website-account.ts`, which ships with `supabase functions deploy website-account`. Until it is deployed, signed-in players see "Membership check is unavailable".

An active membership can create one pull request per editor available to its tier. Each submission atomically changes that editor's claim flag from `false` to `true` before contacting GitHub, so simultaneous requests cannot both proceed. A failed GitHub submission releases the claim for a retry.

## Lapsed memberships

There is no scheduled job and no disabling. Submitted characters stay in the game when their owner's membership lapses; a lapsed player only loses the editors, because every request rechecks the membership live.

The old lapse sync did disable some characters. When such a member opens the editor page with a current membership, [`lib/character-enable.ts`](lib/character-enable.ts) opens a pull request that turns each of their disabled characters back on (see below).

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

The rows imported from the old Supabase table kept their original UUIDs, so character IDs derived from them did not change.

D1 is SQLite: booleans are stored as `0`/`1` and timestamps as ISO-8601 UTC text. The application generates each row's UUID `id`, because subscriber-derived NPC, Wanderer, and Lord IDs are built from it.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text` | primary key, UUID generated by the app |
| `platform` | `text` | `patreon` for every row the app writes now; `afdian` and `boosty` rows are imported history and open no editor |
| `subscriber_email` | `text` | normalized email from the website account or Patreon when the row was created, or `no email`; informational only and never updated |
| `subscriber_id` | `text` | Patreon user ID (the link between a website account and its row) |
| `is_active` | `integer` (0/1) | historical; no longer read or written |
| `has_claimed_npc_editor` | `integer` (0/1) | becomes `true` after the NPC submission succeeds |
| `has_claimed_wanderer_editor` | `integer` (0/1) | becomes `true` after the Wanderer submission succeeds |
| `has_claimed_lord_editor` | `integer` (0/1) | becomes `true` after the Lord submission succeeds |
| `npc_disable_pr_url` | `text` | historical: disable PR URL from the old lapse sync |
| `npc_disable_processed_at` | `text` (ISO time) | historical: set when the old lapse sync disabled the NPC |
| `npc_enable_pr_url` | `text` | reactivation PR URL, or `null` if the NPC was already enabled |
| `npc_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the NPC is already enabled |
| `wanderer_disable_pr_url` | `text` | historical: disable PR URL from the old lapse sync |
| `wanderer_disable_processed_at` | `text` (ISO time) | historical: set when the old lapse sync disabled the Wanderer |
| `wanderer_enable_pr_url` | `text` | reactivation PR URL, or `null` if the Wanderer was already enabled |
| `wanderer_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the Wanderer is already enabled |
| `lord_disable_pr_url` | `text` | historical: disable PR URL from the old lapse sync |
| `lord_disable_processed_at` | `text` (ISO time) | historical: set when the old lapse sync disabled the Lord |
| `lord_enable_pr_url` | `text` | reactivation PR URL, or `null` if the Lord was already enabled |
| `lord_enable_processed_at` | `text` (ISO time) | set after the enable PR is opened or the Lord is already enabled |
| `tier_id` | `text` | historical; no longer written (the tier is read live) |
| `tier_title` | `text` | historical; no longer written |
| `amount_sub` | `real` | historical monthly amount from the imported data; no longer written |
| `afdian_access_sent_at` | `text` (ISO time) | historical; no longer written |
| `created_at` | `text` | defaults to the current UTC time |

None of the historical columns grants editor access.

The migration also adds a unique provider-identity index so each Patreon member has one row. Only the Worker's `DB` binding can reach the database; there is no browser or public access.

## GitHub pull requests

Use a fine-grained token scoped to only the target repository with:

- **Contents: Read and write**
- **Pull requests: Read and write**

The defaults target BannerlordCoop's `development` branch and the rosters under
`deploy/ModuleData/`; override them with `GITHUB_BASE_BRANCH` and the `GITHUB_*_PATH` variables in
[`.env.example`](.env.example) only when testing against another branch or roster. Each editor's
roster files, branch prefixes and PR text are defined in
[`lib/character-rosters.ts`](lib/character-rosters.ts), and [`lib/github.ts`](lib/github.ts) runs
the same pull-request flow for all three.

For each valid submission, the API:

1. reads `refs/heads/GITHUB_BASE_BRANCH` and the editor's roster files at that exact commit;
2. validates each roster's root element and that it does not already contain the submitted character ID;
3. inserts the generated character (and, for Wanderers and Lords, their strings or faction entries) before each roster's closing tag;
4. creates `update-`, `wanderer-` or `lord-<subscriber-reference>-<timestamp>` at the base SHA;
5. commits each merged roster using its existing file SHA;
6. opens a pull request into the base branch; and
7. if anything after the branch is created fails, closes the pull request it opened and deletes the branch it created.

Re-enabling a character the old lapse sync disabled works the same way for all three editors. The app derives the character ID from the subscription row, reads the current base roster, and changes only that character's enabled flag back to `true`, on a deterministic `enable-` / `enable-wanderer-` / `enable-lord-<subscriber-reference>-<base-sha>` branch. A retry reuses an open PR or a leftover branch instead of opening a duplicate, an unmerged disable PR is closed first, and a character that is already enabled on the base branch is recorded as done without an empty PR. The PR URL and completion time are stored in the `*_enable_*` columns. A GitHub failure stays pending and is retried on the member's next visit to the editor. The claim flags are never reset.

The server re-checks everything the browser built before opening a PR ([`lib/xml-server.ts`](lib/xml-server.ts)): for every editor, size, well-formedness, no DTD or entities, no element or attribute the editor does not produce, a character ID derived from the subscription row, and a server-controlled roster path. Per editor it also pins the fixed template attributes and checks the NPC's name, culture, town, location, greeting, face and gear; the Wanderer's name, voice, age, culture, skill template, face, personality traits, gear and its eight dialogue strings; and the Lord's name, voice, face, archetype presets and traits.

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
