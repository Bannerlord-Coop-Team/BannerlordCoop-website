# Afdian account linking

Links a website account to one Afdian (爱发电) user through Afdian OAuth2, so later
work can grant the Afdian Discord role that gates nightly downloads. It does not
check sponsorship, assign roles or unlink.

| Website piece | Role |
| --- | --- |
| `/account` Afdian section (`AfdianConnection`) | Shows `status`; hidden when `afdian-link` can't be read (for example before it is deployed) |
| `linkAfdianAccount` server action | Calls `start`, redirects only to `https://afdian.com/oauth2/authorize` |
| `/account/afdian/callback` | Relays `code` and `state` to `complete`, returns to `/account?afdian=linked\|expired\|in_use\|error` |

## Flow

The `afdian-link` Edge function takes `POST` JSON with the caller's Supabase bearer
token. Afdian redirects to the **website** callback, which relays `code` and `state`.

| Operation | Body | Success | Errors |
| --- | --- | --- | --- |
| `status` | `{"operation":"status"}` | `200 {"linked"}` | `400 invalid_request`, `401 unauthorized` |
| `start` | `{"operation":"start"}` | `200 {"url"}`: Afdian authorize URL; replaces the caller's pending state (10 min) | `400 invalid_request`, `401 unauthorized` |
| `complete` | `{"operation":"complete","code","state"}` | `200 {"linked":true}` | `400 invalid_request`, `401 unauthorized`, `400 expired` (missing, used, expired or another user's state), `400 afdian_rejected` (Afdian `ec != 200`), `502 afdian_unavailable` (transport, non-2xx, non-JSON or no valid `user_id`), `409 afdian_account_in_use` |

- `401 unauthorized` means a missing or rejected bearer (Auth 4xx); an Auth outage (5xx,
  timeout) is `503 unavailable`.
- Any other failure is `503 unavailable`; logs carry only a fixed `stage` or `reason`,
  the error `kind` (its name), the HTTP status or Afdian's numeric `ec`, never messages,
  codes, tokens, bodies or account IDs.
- The state is consumed before the code exchange (codes are single-use); a failed
  exchange needs a fresh `start`.
- Re-linking the same website account replaces its Afdian user.

## Storage

Migration `supabase/migrations/20261204213000_afdian_account_links.sql`:

| Table | Holds | Constraint |
| --- | --- | --- |
| `afdian_oauth_states` | SHA-256 of the pending state, expiry | one row per `user_id` |
| `afdian_accounts` | linked Afdian `user_id`, `linked_at` | one row per `user_id`; `afdian_user_id` unique |

Both have RLS and only `service_role` grants.

## Setup

1. The migration ledger is shared with ControlPlane, so never `supabase db push` from
   this repo. A paired ControlPlane PR pins the exact SQL bytes (website PR, commit,
   size, SHA-256) in `scripts/hosting-supabase-release-migrations.mjs`, and the ordinary
   ControlPlane release applies it. Its version must sort after every applied version.
2. Set Edge Function secrets (`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided):

   | Secret | Value |
   | --- | --- |
   | `AFDIAN_CLIENT_ID` | Afdian OAuth app client ID |
   | `AFDIAN_CLIENT_SECRET` | Afdian OAuth app client secret |
   | `AFDIAN_REDIRECT_URI` | HTTPS website callback, e.g. `https://<site>/account/afdian/callback`; register the exact value with the Afdian app |

3. Deploy (`supabase/config.toml` sets `verify_jwt = false`; the function checks the bearer itself):

   ```sh
   npx --yes supabase@2.120.0 functions deploy afdian-link --project-ref <project-ref> --use-api --no-verify-jwt
   ```

## Validation

```sh
npx tsx --test supabase/functions/_shared/afdian-link.test.ts tests/afdian-account-links-migration.test.ts
```

Provider and Auth tests are synthetic; a live Afdian round trip needs the website callback.
