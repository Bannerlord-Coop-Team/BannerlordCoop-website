# Nightly access v2 contract

V2 signs installers in with a **website account** and approves when the account has a funding source.
V1 (`/v1/device/*`, Discord OAuth, `install.cmd`) is unchanged and keeps running beside it.

## Parts

| Part | Owner | Change |
|---|---|---|
| Edge Function `nightly-gateway-v2` | `supabase/functions/nightly-gateway-v2`, `_shared/nightly-v2/` | New: device sessions, approval, sponsorship, token issue |
| Schema `nightly_gateway_v2` | `supabase/migrations` | New tables keyed by website account id (`auth.users.id`) |
| Worker `nightly-gateway` | `nightly-gateway/src` | Forward `/v2/device/*`, redirect `/v2/activate`, accept v2 download tokens |
| Website | `src/app/nightly/v2/*` | Activate, claim and sponsor pages behind website sign-in |
| Installer | `BannerlordCoop.Installer` PR #1 | Call `/v2/device/*`, new wording, `funding_required` |

## Entitlement

Approved when **any** adapter qualifies the account (`EntitlementAdapter.check(accountId)` answers `funded`, `unfunded` or `unavailable`):

| Adapter | Reads | `funded` | `unfunded` | `unavailable` |
|---|---|---|---|---|
| Patreon | `patreon_roles.memberships` where `website_user_id = accountId` | A membership is `eligible` | None is, and no link is unread | None is, and a link is unread |
| Boosty | `membership_provider_heads` where `provider = 'boosty'` and `link_state = 'linked'` | A level verified at most 48 h ago | No linked head, or no level and a confirmed end | A level verified longer ago, or no level without a confirmed end |
| Discord roles | Guild roles of the account's linked Discord identity | A nightly role | No nightly role, not in the guild, or not exactly one identity | Only as a failed read |

- Patreon `eligible` is the Discord role's rule: only the standard tier among the entitled tiers counts; members of higher tiers without it need the Discord role.
- A Patreon link is unread while it is under 10 minutes old and the role sync has not read it since it was made.
- A Boosty level is a non-empty `evidence->'tierIds'`: any active paid level. `verification = 'qualifying'` is the hosting price minimum, too strict for nightly.
- A Boosty level's age is its `verifiedAt`, too old when missing or unparsable, so nobody stays funded for ever once the sync stops.
- A confirmed Boosty end is `paidAccessEndedAt`, whatever its age; without it no level proves nothing, because the sync also stores none when it is uncertain.
- Nightly roles are staff, tester, Competition Winner and Patreon/Boosty/Afdian supporter.
- Only Discord's Unknown Member (10007) or Unknown User (10013) means not in the guild; any other error, Unknown Guild included, or malformed reply is a failed read.
- The first adapter that says yes decides, without waiting for the others.
- No adapter qualifying while any adapter failed or was `unavailable` is `503 entitlement_unavailable`, never a denial: it parks no device and revokes nothing of that account's.
- `approve` with the account's own funding unreadable is still `sponsored-approved` when a still-funded sponsor gives it a seat; otherwise it is that 503.
- A failed read is logged as `nightly_v2_entitlement_source_failed` with the adapter's name and cause; an adapter's own `unavailable` as `nightly_v2_entitlement_unconfirmed` with its name.
- Afdian has no stored funding status yet and is covered by its Discord role.

## Installer routes (Worker forwards from `https://nightly.bannerlordcoop.com`, unauthenticated)

Same wire shapes as v1, form-encoded requests, snake_case JSON replies.

| Route | Request | Replies |
|---|---|---|
| `POST /v2/device/sessions` | `client=installer` | `201 {device_code, user_code, verification_uri, expires_in, interval}` |
| `POST /v2/device/token` | `device_code=<43 char base64url>` | `200 {access_token, token_type: "Bearer", expires_in}` · `428 authorization_pending` · `403 funding_required` · `409 already_used` · `400 expired_token` / `invalid_request` · `503 entitlement_unavailable` |

- `user_code`: `^[A-Z2-9]{4}-[A-Z2-9]{4}$`. `device_code` and `access_token`: `^[A-Za-z0-9_-]{43}$`.
- The Worker rewrites `verification_uri` to `https://nightly.bannerlordcoop.com/v2/activate?code=<user_code>`, which 302s to `https://bannerlordcoop.com/nightly/v2/activate?code=<user_code>`.
- `403 funding_required` is returned once the website declined the session (see `/v2/device/decline`), or when the approving sponsor is no longer funded or removed the account's seat before the poll.
- Creating a session first deletes up to 100 device sessions, with their download sessions, that expired more than 3600 s ago.
- The access token is a download token: the Worker accepts it on `GET /v1/manifests/release` and `/v1/artifacts/*` by looking up `sha256(token)` in `nightly_gateway_v2.download_sessions` after `nightly_gateway.download_sessions`. Lifetime 3600 s.

## Website routes (Next.js server only)

Headers: `x-nightly-website-key: <NIGHTLY_WEBSITE_KEY>` and `authorization: Bearer <signed-in user's Supabase access token>`. JSON body and reply. The function resolves the account from the bearer token; the website never sends an account id it chose.

| Route | Body | Replies |
|---|---|---|
| `POST /v2/device/approve` | `{user_code}` | `200 {outcome: "approved"}` · `200 {outcome: "sponsored-approved"}` · `200 {outcome: "needs-sponsor", device_id, previous_sponsor_revoked}` · `400 invalid_code` / `expired` |
| `POST /v2/device/decline` | `{device_id}` | `200 {outcome: "declined"}` · `400 expired` |
| `POST /v2/sponsorship/claim` | `{device_id, sponsor_code}` | `200 {outcome: "sponsored-approved"}` · `400 invalid_sponsor_code` / `expired` · `409 seats_full` / `already_sponsored` |
| `POST /v2/sponsor/portal` | `{}` | `200 {seats: [{account_id, label, created_at}], seat_limit}` · `403 funding_required` |
| `POST /v2/sponsor/code` | `{}` | `200 {sponsor_code}` (shown once, replaces the previous one) · `403 funding_required` |
| `POST /v2/sponsor/remove` | `{account_id}` | `200 {removed: true}` · `403 funding_required` |

- Any route: `401 unauthorized` (missing or wrong website key), `401 authorization_expired` (missing or rejected user token), `400 invalid_request` (malformed body), `413 request_too_large` (body over 4 KiB), `503 entitlement_unavailable`, `500 internal_error` (any unexpected failure; an Auth outage is logged as `website_auth_unavailable`, with what failed as `origin`).
- `device_id` and `account_id` are lowercase UUIDs: `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`.
- `sponsor_code` is issued as `^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$`; a claim may send it in any case and padded, up to 128 characters.
- `label` is the account's website display name from its auth metadata, at most 64 characters, or `null`. `created_at` is epoch seconds.
- A funded account is its own sponsor. An unfunded account with a seat under a still-funded sponsor is `sponsored-approved` without a code.
- Repeating `approve` or `claim` for a live device this account already got approved (lost reply, double click) answers the original outcome and changes nothing. A `claim` for a device approved through the account's own funding redeemed no code, so it is `400 expired`.
- A device parked by `approve` belongs to that account: `approve`, `decline` and `claim` from any other account are `400 expired`, also when two accounts race for it.
- `invalid_sponsor_code` covers unknown, own and lapsed sponsors' codes, and one replaced or withdrawn while the claim runs. `already_sponsored` is a seat under another sponsor who is still funded.
- A sponsor found unfunded at a re-check loses their seats, sponsor code and issued download sessions. Re-checks happen when:
  - the sponsor uses a `/v2/sponsor/*` route;
  - a friend's claim or approval depends on them;
  - an installer approved under them, a friend's or their own, polls.
- `approve` for an account's own installer is not a re-check: unfunded, it revokes nothing of that account's.

## Configuration

| Setting | Where | Value |
|---|---|---|
| `NIGHTLY_WEBSITE_KEY` | Function secret, website env | Same key as v1 |
| `NIGHTLY_V2_FUNCTION_URL` | Worker var, website env | `https://wfvqnijwuyqjibhlcrhz.supabase.co/functions/v1/nightly-gateway-v2` |
| `DISCORD_BOT_TOKEN` | Function secret | Same bot as v1, for the Discord roles adapter |
