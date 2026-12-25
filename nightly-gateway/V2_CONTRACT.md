# Nightly access v2 contract

V2 signs installers in with a **website account** and approves accounts that have a funding source.
V1 (`/v1/device/*`, Discord sign-in, `install.cmd`) keeps running unchanged beside it.

| Part | Where |
|---|---|
| Edge Function `nightly-gateway-v2` | `supabase/functions/nightly-gateway-v2`, `_shared/nightly-v2/` |
| Schema `nightly_gateway_v2`, keyed by `auth.users.id` | `supabase/migrations` |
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
- An unfunded account can prove an existing seat by signing in with or linking its original Discord identity. A sponsor without a website account is checked through the live Discord role adapter on approval and token issue. The private sponsor key identifies that member in v2 seats and sessions. A later verified sponsor link brings those seats into the same pool. No Auth user is created by the gateway.
- The v2 claim form accepts the current v2 hash or an active, unretired Discord grant hash. A match in both schemas is rejected. The claim transaction checks the same owner again before committing. Creating a replacement on the website retires the linked Discord hash in the same transaction and leaves seats intact.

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
- `label` is the account's display name or `null`; `created_at` is epoch seconds.
- The sponsor portal counts linked pairs once, using the earliest seat date. For an unlinked friend,
  `account_id` is an opaque reservation handle and `label` is a short reservation label. Removal
  checks the current sponsor and reservation again. Reload on `reservation_changed`.
- Friends can link Discord in a separate tab and retry approval on the original device. A seat
  already linked to another login requires signing in with that Discord account on a fresh session.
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

Apply `20261225061000_nightly_gateway_sponsor_reservations.sql` before either updated Edge function.
The four grant, code and seat tables take brief ACCESS EXCLUSIVE locks through commit to add
nullable columns. Lock acquisition times out after one second per lock. The two existing trigger
functions keep their advisory locks and exclude revoked seats. There is no backfill, validation
scan or heap rewrite. Existing devices and downloads are untouched.

At 573 grants, 827 Discord seats, nine website codes and nine website seats, allow under a
second of uncontended DDL and tens of KiB for the empty private table and indexes, excluding
catalogs and WAL. Expect well under 1 MiB for 573 eventual sponsor references. These are
estimates. The cost at deployment is independent of the number of existing seats.

A Discord sponsor reference is an internal UUID for eligibility checks when no website identity
exists. It cannot sign in. Only verified identity links may bind a reservation. A null
`revoked_at` marks a live row. Retiring a grant's code leaves its seats intact.

## Shared pool

Deploy both Edge readers together after the reservation migration. Older readers ignore revocations,
so never roll one back in isolation once retained rows are in use. The gateways take the same
transaction advisory lock for seat changes, then resolve verified links and count the union of
active accounts and still unlinked Discord friends. No Discord call holds that lock. Never evict
a friend to meet the limit after linking. An exact reservation can carry over even above ten.

Removal in either portal retires the pair on both sides and expires their downloads. A sponsored
poll must lock an active seat before it issues a credential. An unavailable sponsor check returns
503 and leaves eligibility untouched.
