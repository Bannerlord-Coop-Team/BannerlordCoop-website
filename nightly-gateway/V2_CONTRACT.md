# Nightly access v2 contract

V2 signs installers in with a **website account** and approves accounts that have a funding source.
The Windows and Linux launchers download the current PowerShell and Bash scripts. Both
start and poll `/v2/device/*` and require the exact `/v2/activate?code=` URL for that session.
A temporary 503 leaves the same device retryable until its deadline. Older saved scripts
retain `/v1/device/*` compatibility as described in [the Worker guide](README.md).

| Part | Where |
|---|---|
| Edge Function `nightly-gateway-v2` | `supabase/functions/nightly-gateway-v2`, `_shared/nightly-v2/` |
| Schema `nightly_gateway_v2` with website UUIDs and private Discord keys | `supabase/migrations` |
| Worker: forwards `/v2/device/*`, redirects `/v2/activate`, accepts v2 download tokens | `nightly-gateway/src` |
| Website pages behind sign-in | `src/app/nightly/v2/*` |

## Funding

| Adapter | Reads | `funded` | `unavailable` (can't tell) |
|---|---|---|---|
| Patreon | `patreon_roles.memberships` and linked `membership_heads` evidence | A membership is `eligible`, or the evidence is `qualifying` ($20+ tiers) or lists a paid tier below $20 | A patron not read since linking, or `review_required` without a tier; a link under 10 minutes old without a membership |
| Boosty | Linked `membership_provider_heads` evidence | A paid level verified at most 48 h ago | An older level, or no level without `paidAccessEndedAt` |
| Discord roles | Guild roles of the one linked Discord identity | A nightly role | - |

- Anything else is `unfunded`. A failed read is `unavailable`; only Discord codes 10007 and 10013 mean "not a member".
- Adapters are asked in that order until one says `funded`. Without one, any `unavailable` makes the answer `503 entitlement_unavailable`, which denies and revokes nothing.
- An account whose own funding is `unavailable` is still approved under a funded sponsor.
- Afdian supporters qualify through their Discord role.
- A linked account may use its Discord seat in place. Each original seat is independent, including historical duplicates.

## Installer routes

Through `https://nightly.bannerlordcoop.com`, unauthenticated, form-encoded requests and JSON replies as in v1.

| Route | Request | Replies |
|---|---|---|
| `POST /v2/device/sessions` | `client=installer` | `201 {device_code, user_code, verification_uri, expires_in, interval}` |
| `POST /v2/device/token` | `device_code` | `200 {access_token, token_type: "Bearer", expires_in}` · `428 authorization_pending` · `403 funding_required` · `409 already_used` · `400 expired_token` / `invalid_request` · `503 entitlement_unavailable` |

- `user_code` is `^[A-Z2-9]{4}-[A-Z2-9]{4}$`; `device_code` and `access_token` are `^[A-Za-z0-9_-]{43}$`.
- `verification_uri` is `https://nightly.bannerlordcoop.com/v2/activate?code=<user_code>`, a 302 to the website's `/nightly/v2/activate`.
- `403 funding_required`: the account declined, its sponsor's funding ended, or the sponsor removed its seat.
- The token works for 3600 s on `GET /v1/manifests/release` and `/v1/artifacts/*`.

## Website routes

Next.js server only, JSON, with `x-nightly-website-key` and `authorization: Bearer <the user's Supabase access token>`. The account always comes from the token.

| Route | Body | Replies |
|---|---|---|
| `POST /v2/device/approve` | `{user_code}` | `200 {outcome: "approved"}` · `{outcome: "sponsored-approved"}` · `{outcome: "needs-sponsor", device_id, previous_sponsor_revoked}` · `400 invalid_code` / `expired` |
| `POST /v2/device/decline` | `{device_id}` | `200 {outcome: "declined"}` · `400 expired` |
| `POST /v2/sponsorship/claim` | `{device_id, sponsor_code}` | `200 {outcome: "sponsored-approved"}` · `400 invalid_sponsor_code` / `expired` · `409 seats_full` / `already_sponsored` |
| `POST /v2/sponsor/portal` | `{}` | `200 {seats: [{account_id, label, created_at}], seat_limit, discord_linked}` · `403 funding_required` |
| `POST /v2/sponsor/code` | `{}` | `200 {sponsor_code}`, shown once, replaces the previous one · `403 funding_required` |
| `POST /v2/sponsor/remove` | `{account_id}` | `200 {removed: true}` · `400 reservation_changed` · `403 funding_required` |

- Any route: `401 unauthorized` (website key), `401 authorization_expired` (user token), `400 invalid_request`, `413 request_too_large`, `503 entitlement_unavailable`, `500 internal_error` (also an Auth outage).
- `label` contains the Discord account ID, a website display name or `null`. `created_at` is epoch seconds.
- The website and the legacy read API return all active seats, including both historical entries for
  a friend. Both `account_id` and the legacy response's `discord_user_id` carry the original friend ID.
  Remove an entry by that exact ID under the sponsor lock. Never translate a friend's current link.
  During rollout publish the compatible website decoder before the Edge functions.
- Friends can link Discord in a separate tab and retry approval on the original device. Signing in
  to another website account requires starting a fresh device session.
- `needs-sponsor` ties the device to that account; any other account gets `400 expired`.
- Repeating a successful `approve` or `claim` answers the same outcome.
- `already_sponsored` means a seat under another sponsor who is still funded.
- A sponsor found `unfunded` loses their seats, code and issued downloads. They are checked on `/v2/sponsor/*`, when a friend's claim or approval depends on them, and when an installer approved under them polls.

## Settings

| Setting | Where |
|---|---|
| `NIGHTLY_WEBSITE_KEY` | Function secret and website env, same value as v1 |
| `NIGHTLY_V2_FUNCTION_URL` | Worker var and website env |
| `DISCORD_BOT_TOKEN` | Function secret, same bot as v1 |

## Sponsorship storage and rollout

Apply `20261225080000_nightly_gateway_sponsor_reservations.sql` before either updated Edge function.
The four grant, code and seat tables take brief ACCESS EXCLUSIVE locks through commit to add
nullable columns. Lock acquisition times out after one second per lock. The two existing trigger
functions keep their advisory locks and exclude revoked seats. There is no backfill, validation
scan or heap rewrite. Existing devices and downloads are untouched.

At 573 grants, 827 Discord seats, nine website codes and nine website seats, allow under a
second of uncontended DDL and tens of KiB for the empty private tables and indexes, excluding
catalogs and WAL. Expect well under 1 MiB for 573 eventual identity references. These are
estimates. The cost at deployment is independent of the number of existing seats.

The lock order is website seats, website codes, Discord seats, then Discord grants.
A Discord subject gets a private UUID for storage only. A device proof names the exact
right used, including its source, both original identities and any new claim generation.
Neither private table contains website credentials. Proof storage grows with approvals.
A null `revoked_at` marks a live row. Retiring a grant's code leaves its seats intact.

Permanent row guards on both seat tables, Discord grants and website codes enforce
**retire by UPDATE only**. An obsolete handler attempting a physical removal fails
the transaction, including a cascading grant removal. Neither gateway schema has a
foreign key to Auth users. Account deletion keeps the existing retention behaviour.
Run the migration and deploy both readers in one quiet session, minutes apart.

## Combined seats and staged deployment

Follow the [release runbook](SPONSOR_ROLLOUT.md) for stage gates, observations and rollback.

Keep `NIGHTLY_SOFT_RETIREMENT` unset during the initial deploy. Never enable retirement on #569 alone.
Apply the migration and deploy **both** Edge functions with the final payment recheck from #570 or later.
Updated readers understand retired rows and issue against a checked seat. They return retryable 503
on replacements and removals while the old instances drain. Claims stay open. Uncertain funding never retires
anything. Wait for both previous revisions to drain and verify both readers, including a device and
download opened before the deploy. Verify both deployed rechecks in Discord mode.
After 15 minutes of observation, a full maximum request lifetime with no traffic to old versions
and separate approval, set `NIGHTLY_SOFT_RETIREMENT=enabled`. Website mode follows later.
Keep both readers deployed even if retirement is paused again. Pre-migration binaries ignore retired rows.

An account can use each identity it currently proves. A Discord role or a website payment suffices.
Check identities again under ordered transaction locks on positive and negative results. Each active
row spends one place. Even above ten, existing rights continue. Only new admissions are blocked.
New claims use v2 storage with the code issuer and the claimant as proved. Neither a login nor a link
creates a seat. Removal targets the original row and its downloads only. If Discord reports Unknown
Guild (404/10004) for the signed-in user's own membership, the gateway checks that user with the
bot. A confirmed nonmember can still use a seat or enter a code. Unknown Guild from the bot and
provider outages give 503 if no other source qualifies.

A link committed after the identity check can leave an extra seat or a previous code live until the next replacement.
A friend who unlinks Discord mid-approval may need to restart the installer to use another seat.

During the short overlap an in-flight installer may need a restart and a pool can exceed ten by multiple seats.
A refused legacy deletion rolls back the old request. Retry after both previous revisions drain.

## Shared code redemption

Both claim routes accept an existing Discord or website code, including a code owned by
a Discord sponsor with no website account. A hash with multiple owners fails closed.
An explicit replacement retires the codes of all identities the sponsor currently proves
and stores a single replacement hash in v2. A later unlink leaves the code and each seat
with the identity that issued it. Redeeming a Discord code never assigns ownership to a
website account merely because the sponsor happens to be linked at the time.

Deploy both handlers together. Claims stay open. Enable replacements only at the retirement step above.
Keep this pair or later readers on rollback so a saved installer can
redeem the same replacement as a website user.

A negative check may retire only unchanged rights. Detect intervening writes by their PostgreSQL
row versions. Reconfirm Discord immediately before the transaction and re-read database payment
evidence under the sponsor lock. A changed right, link or uncertain result requires a fresh check.

## Sponsor management

`/nightly/v2/sponsor` is the only user-facing portal. Saved sponsor links and unfinished
portal logins lead there. The Discord code creation route is retired. The website route
requires a signed-in account and rechecks sponsor funding. Link the original Discord to
manage seats and codes held there. Existing claims, devices and downloads remain readable.
