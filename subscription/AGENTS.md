# Subscription editors: contributor guidance

This folder is a separate Next.js app, deployed as its own Cloudflare Worker
(`bannerlordcoop-subscription`) under `/subscription`. It shares only the
Supabase sign-in cookie with the main site. See [README.md](README.md) for setup,
D1 and deployment.

- Run `npm run subscription:check` from the repository root (typecheck, lint,
  tests) before pushing. `npm --prefix subscription run build` checks the build.
- Editor access tiers live in one table, `PATREON_EDITOR_TIERS` in
  [`lib/editor-access.ts`](lib/editor-access.ts). A tier ID change also needs
  the `qualifyingTierIds` in
  [`docs/patreon-allocation-webhooks.md`](../docs/patreon-allocation-webhooks.md)
  ("Coordinated rollout").
- Roster file paths in the mod repo live in
  [`lib/character-rosters.ts`](lib/character-rosters.ts).
- [`lib/xml-server.ts`](lib/xml-server.ts) is the only check before XML reaches
  a PR in the mod repo. Any new element or attribute an editor produces must be
  added to that editor's shape there, with a tamper test.
- The Patreon entitlement response is a contract with the `website-account`
  Edge Function: keep [`patreon-entitlement.v1.json`](../supabase/functions/_shared/patreon-entitlement.v1.json)
  and `patreon-entitlement-refused.v1.json` in step with
  `supabase/functions/_shared/website-account.ts`, which produces them, and
  [`lib/patreon-entitlement.ts`](lib/patreon-entitlement.ts), which parses them.
  Both sides test against them.
- This Next.js version differs from older releases. Read the relevant guide in
  `node_modules/next/dist/docs/` before writing Next.js code. `next dev` may
  re-add a generated rules block to this file; leave it out of commits.
