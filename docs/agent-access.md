# Agent access

AI agents do scoped admin work through an MCP server at `POST /api/mcp`. An administrator connects one by approving it in the browser (OAuth), or issues it a key at `/admin/agents`. Agents never sign in to Supabase or hold the `Admin` role.

## Decision

| Option | Verdict | Why |
| --- | --- | --- |
| **Website-issued scoped keys + remote MCP server** | Chosen | One audited path with its own scopes, spend limit and revocation. MCP clients (Claude Code, Cursor) use it with a bearer header and discover the tools |
| Agent keys calling the existing server actions and Edge Functions | Rejected | Those trust a Supabase JWT with `Admin`; accepting a second credential there widens every existing route |
| Passing the VPS Manager's own `vpsm_` keys through the MCP server | Rejected | MCP forbids forwarding tokens issued for another service. Those keys have no spend limit, live price check, rate limit or read audit, and only cover VPSs |
| OAuth 2.1 sign-in with the website's own tokens | Chosen, beside keys | Give a client only the URL and it connects itself. Its tokens name an agent row, so every rule above applies unchanged. Keys stay for agents that run unattended |
| OAuth through Supabase Auth's own OAuth server | Rejected | Its tokens are the administrator's Supabase session, so full `Admin` |
| Open client registration (RFC 7591) | Rejected | Deprecated in the MCP spec, and it lets anyone name themselves anything. Claude Code, claude.ai and Codex all publish a client document instead |

## Request path

| Step | Code |
| --- | --- |
| Refuse foreign origins, authenticate the key or access token, serve MCP (2025 and 2026-07-28 clients) | `src/app/lib/agents/mcp-endpoint.ts` |
| Tools, input formats, live price check | `src/app/lib/agents/vps-tools.ts` |
| Audit row before the action, settlement after it | `src/app/lib/agents/audited-action.ts` |
| Liveness, scope, rate limit, idempotency, spend limit | `website_agent_begin` in `20261222120000_website_agent_access.sql` |
| VPS Manager call with the website's own `read` + `order` manager key | `src/app/api/mcp/route.ts` |

## Sign-in

| Step | Code |
| --- | --- |
| 401 points to `/.well-known/oauth-protected-resource/api/mcp`, which names this website as the sign-in server | `mcp-endpoint.ts`, `oauth/metadata.ts` |
| The client's published document is read. Only `claude.ai/oauth/` and `chatgpt.com/oauth/` are trusted; another publisher is one line in `oauth/client.ts` | `oauth/client.ts` |
| `/admin/agents/connect`: signed-out visitors sign in first, members who are not `Admin` get the not-found page, an administrator picks scopes, expiry and spend limit | `src/app/admin/agents/connect` |
| The code goes back to an address the client published; any port on the administrator's own computer | `oauth/authorization-request.ts` |
| `POST /api/oauth/token` swaps the code (PKCE), and later each refresh token, for a new pair | `oauth/token-endpoint.ts`, `website_agent_exchange_code` and `website_agent_refresh` |

| Secret | Lifetime | Used twice |
| --- | --- | --- |
| Code | 1 minute, once | The agent is revoked |
| Access token | 1 hour, never past the agent's expiry | n/a |
| Refresh token | Until the agent expires; replaced on each use | Allowed for 30 seconds (lost answer, two processes); later, the agent is revoked |

- The administrator check runs in the page, in the approval action and again in SQL (see [Agents and their secrets](#agents-and-their-secrets)).
- `/api/mcp` itself must answer anyone with a 401, or a client could not find the sign-in. It shows no tools or data before a valid token.
- An agent revoked for a secret used twice shows as `revoked` at `/admin/agents`; the reason is a warning with its id in the Postgres logs.
- Each approval is a new agent. Connecting again leaves the earlier one until it expires or is revoked.

## Scopes and tools

| Scope | Tools | Limits |
| --- | --- | --- |
| `vps.read` | `list_vps_providers`, `list_vps`, `list_vps_plans`, `list_vps_orders` | Cached manager reads only |
| `vps.order` | `order_vps` | Spend limit, price check, idempotency key |
| None | Cancel, reinstall, reboot, rescue, pay an invoice, roles, keys, Control Plane | Not reachable; see below |

Both scopes: at most 30 actions a minute per agent.

### Human confirmation

| Action | Confirmation | Why |
| --- | --- | --- |
| Order | Given in advance: the administrator sets the agent's total spend limit | The manager already allowlists plans. The limit counts first terms only; renewals go on until a human cancels |
| Pay, cancel, reinstall, reboot, rescue | Always a human at `/admin/vps` | The website refuses cancel and reinstall on CP-registered VPSs (TRM2) using the CP host list, which only an `Admin` session can read. Without that check an agent must not have them |

## Agents and their secrets

Every agent, connected or with a key:

- Expiry 1–90 days, required. A spend limit of $1–$1,000 is required with `vps.order`.
- Added only from an administrator's own session. SQL refuses impersonated sessions and password sessions, since people sign in by Google, Discord or email code.
- Refused from the next request on when revoked, expired, or when the administrator who added it loses `Admin`. Regaining the role revives agents that are neither revoked nor expired.

Keys, codes and tokens:

- `bcweb_` plus 256 random bits. Only the SHA-256 is stored, and no API role can read the tables.
- A key is shown once, to the administrator who issued it.
- Lookup is by digest, so there is no secret comparison whose timing could leak one.

## Order outcomes

| Outcome | Money and idempotency key | Agent sees |
| --- | --- | --- |
| `succeeded` | Held; a retry replays the stored result | The order |
| `failed` (nothing was applied) | Released | The closed error code |
| `unknown`, or `started` and never settled | Held; never resent | `outcome_unknown`: check the orders, involve a human |

- Every action that starts has an audit row, and so has one refused for its scope or spend limit. Calls from an inactive agent, over the rate limit or repeating an idempotency key did nothing new and add none.
- `website_agent_events.id` is the manager's `Idempotency-Key`, and the event stores the manager's `auditEventId`, so the two audit logs join.
- Manager audit rows show `agent:<website manager key id>` for every website agent; `/admin/agents` shows which one and who added it.

## Threat model

| Threat | Control | What remains |
| --- | --- | --- |
| Key leaks | Scopes, expiry, spend limit, instant revocation | Up to the remaining spend limit on allowlisted plans |
| Agent is prompt-injected or careless | No destructive tools; price must match; one order per idempotency key | Unneeded orders within the limit |
| Agent escalates to `Admin` or mints keys | The endpoint ignores cookies and JWTs; keys and tokens work nowhere else; no such tool | An agent that already holds an administrator's session, or drives a browser signed in as one |
| An administrator is sent a link that connects someone else's agent | Only trusted publishers; codes return only to them and need the starting client's PKCE verifier; the page says to approve only what you started | A program on the administrator's own computer posing as Claude Code or Codex, or claude.ai accepting a code in another person's browser |
| Token or refresh token leaks | One hour of access; a refresh token used twice revokes the agent | Same as a leaked key until then |
| Database read | Hashes only | Names, requests and amounts |
| Website Worker compromised | The manager key has `read` and `order` only | The Worker already holds `SUPABASE_SECRET_KEY`, so this adds no new power |
| Lost response or Worker killed mid-order | Row written first; unsettled counts as spent and is never resent | A human must check the vendor |
| Audit tampering | Triggers refuse deletes and rewrites; no direct grants | A database superuser |
| Secret guessing, request floods | 256-bit keys, codes and tokens; malformed ones never reach the database; per-agent rate limit | Each unknown one costs an indexed lookup; add a Cloudflare rate limit rule for `/api/mcp` and `/api/oauth/token` |

## Rollout

1. Apply `20261222120000_website_agent_access.sql` (`public` tables and functions only).
2. Create the website's own VPS Manager agent key as an administrator: `POST https://vps-manager.bannerlordcoop.com/v1/agents` with an `Idempotency-Key` header and `{"name":"website-mcp","scopes":["read","order"],"expiresInDays":365}`. Never give it `lifecycle` or `pay`. Renew it before it expires; after that every tool fails with `manager_access_refused`.
3. `npx wrangler secret put VPS_MANAGER_AGENT_KEY`. Until it is set, `/api/mcp` answers 503; deleting it turns agent access off.
4. Deploy the website, then add a Cloudflare rate limit rule for `/api/mcp` and `/api/oauth/token`.
5. Add an agent with only `vps.read`, by sign-in or key, and check the activity list at `/admin/agents`. Then add one that orders, with a small limit.
6. Retire the password-based `Admin` user agents sign in as. Production has only one password `Admin`, and `vps-renewal-alert` signs in as such a user, so move that function to another credential first or it stops working.

Connect by signing in as an administrator:

| Client | How |
| --- | --- |
| Claude Code | `claude mcp add --transport http bannerlordcoop https://bannerlordcoop.com/api/mcp`, then `claude mcp login bannerlordcoop` or `/mcp` |
| Codex | `codex mcp add bannerlordcoop --url https://bannerlordcoop.com/api/mcp` |
| claude.ai | Add a custom connector with that URL |

An unattended agent uses a key instead. In Claude Code's `.mcp.json`, read from an environment variable:

```json
{ "mcpServers": { "bannerlordcoop": {
    "type": "http",
    "url": "https://bannerlordcoop.com/api/mcp",
    "headers": { "Authorization": "Bearer ${BANNERLORDCOOP_AGENT_KEY}" }
} } }
```
