# Afdian nightly posts

The `afdian-nightly-post` Edge function posts each nightly build to Afdian (爱发电)
sponsors. A GitHub `workflow_run` webhook on `BannerlordCoop.DedicatedServer` triggers it.
It replaces Bot_UP's Afdian post, which failed silently when its login cookie expired.

## Flow

1. GitHub sends the webhook, signed with `AFDIAN_NIGHTLY_WEBHOOK_SECRET` (`x-hub-signature-256`).
2. The function acts only when a `package-nightly.yml` run finishes as `completed` + `success` + `workflow_dispatch`.
   It replies `202` straight away and does the rest in the background.
3. It reads `server-release.json` from the run's `dedicated-server-release-<sha>` artifact.
4. It skips the run when that artifact is missing (dry runs) or when Afdian already shows the day's title.
5. It publishes a bilingual, sponsor-only post to the nightly plan. The post has the 36-hour signed client and
   server links and their expiry time. The post is plain text, with each label on one line and its bare URL on
   the next: Afdian shows HTML tags literally and turns bare URLs into links itself.

| Reply | Meaning |
| --- | --- |
| `202 accepted` | Nightly run, post started |
| `200 ignored` | Any other event, run or conclusion (including `ping`) |
| `401 unauthorized` | Signature mismatch |
| `405`, `413` | Not `POST`, or a body over 256 KiB |

## Failures

Every failure is logged as `afdian_nightly_post` with an `outcome`. A failure also emails the `REGION_ALERTS`
recipients.

| Reason | Cause | Fix |
| --- | --- | --- |
| `session_expired` | Afdian `ec 40101`, or HTTP 401/403 | Renew the `auth_token` cookie (below) |
| `rejected` | Any other Afdian `ec` | Check the creator account |
| `unknown_outcome` | No answer, or a reply without a result | Check the creator page; a redelivery skips a post that already exists |
| `other` | GitHub, artifact or manifest error, or expired links | Fix the cause |

To retry after the fix, open the DedicatedServer repo and go to Settings → Webhooks → `afdian-nightly-post` →
Recent Deliveries → **Redeliver**. GitHub doesn't retry on its own.

## Secrets

| Secret | Value |
| --- | --- |
| `AFDIAN_ACCESS_TOKEN` | The creator's afdian.com `auth_token` login cookie. It expires; renew it by logging in again |
| `AFDIAN_USER_ID` | The creator's Afdian `user_id`, used for the duplicate check |
| `GITHUB_NIGHTLY_ARTIFACTS_TOKEN` | Fine-grained token: `BannerlordCoop.DedicatedServer` only, Actions read-only |
| `AFDIAN_NIGHTLY_WEBHOOK_SECRET` | The webhook's secret, at least 32 characters |
| `SMTP_PASS` | Shared site mail secret; the function won't start without it |

Deploy it by hand, the same way as `afdian-link`:
`npx supabase functions deploy afdian-nightly-post --project-ref <project-ref>`.
