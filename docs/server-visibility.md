# Server directory and address visibility

## Server access

On a successful authenticated summary, `x-server-access: open` indicates a blank configured password and `x-server-access: password` indicates a configured password. Settings combines this with the directory preference. The owner can choose Public (listed, no password) or Private (unlisted, password required). A listed server with a password and an unlisted server without one both keep their settings until changed. A missing or unknown `x-server-access` header leaves the independent controls in place.

The website reads `server-summary` directly from the control plane on each authenticated page load. The summary header `x-server-access-pending: 1` means the game may still use its previous password. Settings shows a warning until the header is `0`. A missing or invalid value shows the configured setting and explains that it applies after restart.

The website forwards `set-server-access` with a request ID and the exact server revision through the authenticated `my-servers` Edge function. Public has no password field. Private takes a password of 1–128 characters or an explicit null for generation. Only the requesting owner sees a generated password, once. If delivery is uncertain, retrying keeps the original revision and request ID across the server refresh. A replay cannot recover a generated password. The owner can set a new one. A running or sleeping game can keep its previous password until restart. Settings reads the configuration from the refreshed summary, never from an old receipt. The Edge function validates the optional `restartPending` flag on mutation receipts. Older replies use `restartQueued` as a fallback. Only a newly queued restart warrants the 60-second notice. The public directory uses only its own verified `passwordProtected` flag. It never infers joinability from an owner preference.

The header still controls listing independently. Publishing is unavailable during View as. Listing requires campaign consent unless the latest summary confirms a password and no pending restart. The same condition governs automatic retries of stale publication requests. A refused creation retry cannot resolve a lost reply, so the original request stays available alongside a link to My Servers. The password-only form still changes the password without changing listing. The listing rules below apply to the separate visibility operation.

## Current backend compatibility

The website implements the public directory page at `/servers` and the anonymous `public-servers` Edge proxy. The page's server-side directory read uses the existing control-plane public API directly at the fixed reviewed `https://control-plane.bannerlordcoop.com/v1/public/control-plane` endpoint; only the validated server-only `CONTROL_PLANE_ORIGIN` setting can replace its origin. Browser and other Edge consumers retain the proxy. Settings and the header describe Public as allowing discovery with the server's game address; Private excludes the server from the directory. Visibility does not grant management access or change game connection permissions.

This website integration does not establish backend support or deployment availability. CP #144 supplies visibility persistence and mutation. The companion backend change for [CP #196](https://github.com/Bannerlord-Coop-Team/BannerlordCoop.ControlPlane/issues/196) adds the anonymous listing route and migration 088 for ownership consent. Confirm that this backend and its migration are deployed before rollout; a missing backend route is an integration gap, not a temporary outage. If the upstream directory is unavailable, `/servers` reports that the directory could not be loaded right now. It never substitutes private inventory or demo servers. The server-side anonymous read does not depend on Supabase configuration or Edge availability. Check the deployed route and its dependencies when diagnosing an outage; the Settings copy is not a deployment health indicator.

## Public-directory contract and backend requirements

- New servers are private by default. Migration 088 preserves an existing Public preference only when the latest visibility receipt proves the current owner chose Public; inherited or unproven preferences become visibly Private so the owner can opt in again.
- Public servers appear in the anonymous `/servers` directory with their game IP and port, release channel, configured password protection, and a player count when a reliable observation is current.
- Private server addresses are returned only to callers already authorized for that server. A hidden button is not an authorization boundary.
- Authorized users can copy the game endpoint as `IP:port` (bracketed IPv6).
- Changing visibility does not change game connection permissions, firewall rules, passwords, or player allowlists.
- Publishing requires an explicit authorized mutation, not discovery of a running server or the presence of an IP.
- The paired backend excludes deleted, suspended, and entitlement-inactive servers even when marked public. Invalid/unassigned endpoints remain null/empty, disabling Join without inventing an address.
- The paired backend resets visibility to Private atomically when ownership changes, including provider-generation ownership cutover. The new owner must explicitly choose Public. Visibility mutations retain the existing receipt and concurrency contract: fresh writes advance updatedAt, while replays return the original receipt without reapplying later state.
- Removing a server from public listing cannot erase addresses that visitors previously copied.

## Minimal boundaries

The `/servers` shell and anonymous directory start immediately. Authentication and account/hosting status cannot hold up the public listing. Once authentication resolves, My Servers loads alongside account status; it does not wait for membership or allocation checks. Account synchronization still completes before the hosting allocation read, and onboarding uses the same private inventory request as My Servers. Navigation and each section stream through their own loading boundary. No responses or credentials are cached by this page orchestration.

The control plane owns visibility persistence, authorization, and public projection. The website never fetches an administrative inventory to filter it into public data. Missing visibility is private; missing endpoints disable Join. Public reads use a dedicated read-only endpoint, with a bounded allowlisted response and no caching. Private inventory retains its current authentication boundary.

Owner-facing visibility updates use the authenticated user API and optimistic concurrency. Only the current owner may change visibility; manager, support, and administrator rows remain read-only in this user API. The merged CP #143 authenticated summary exposes stored connection fields using its existing durable owner/shared-access checks; the website consumes that authorized response without inventing a different access policy. CP #144 preserves that policy. The older #107 owner/manager-only endpoint restriction is not assumed or enforced by the website; any change needs explicit backend policy agreement. UI hiding is only presentation, not authorization.

Public data consists of the server identity and name, friendly region, observed game state, game endpoint, release channel, password-protection flag, and nullable player count and expiry. Unknown and expired counts display as a dash and are excluded from Has players. A reliable zero is displayed as 0. The directory marks games with configured passwords, including generated ones, as protected. Clearing a password keeps the game protected until the previous game has stopped or the current launch is verified password-free. Owner identities, infrastructure identifiers, agent ports, and credentials stay private. Public pages must not fall back to sample or private server data on failure.

The directory lists games without a password first and then protected games. Within either group it sorts by highest known player count and name. The password-free filter includes only games with `passwordProtected` set to false. Protected rows direct players to ask the owner for the password. Join copies only the address. Visitors can search by name, choose a sort, and filter by password protection, release channel, or whether anyone is playing. Filter and sort settings are shareable in the directory URL. The page refreshes once a minute while visible and on return when a refresh is due.

The server-side request sends only the closed `public-servers` envelope, with no
authorization, cookie or API key. It retains the shared deadline, bounded paging,
strict public response parser, correlation, `no-store` and rejected redirects.
The control plane still listens on loopback behind its existing TLS proxy and
keeps its global public request limits. Direct browser reads must continue using
the Edge proxy because it owns their CORS behavior.

```mermaid
classDiagram
    class Server {
        serverId
        visibility: private | public
        connectionIp
        gamePorts
    }
    class AuthorizedServerSummary {
        serverId
        accessRole
        visibility
        connectionIp
        gamePorts
    }
    class PublicServerSummary {
        serverId
        displayName
        friendlyRegion
        observedGameState
        releaseChannel
        playerCount
        playerCountExpiresAt
        passwordProtected
        connectionIp
        gamePorts
    }
    Server --> AuthorizedServerSummary : authorized projection
    Server --> PublicServerSummary : public only
```

```mermaid
flowchart LR
    Visitor --> Website[Website public directory]
    Website --> PublicCP[CP public directory endpoint]
    PublicClient[Other public clients] --> PublicEdge[Read-only public Edge proxy]
    PublicEdge --> PublicCP[CP public directory endpoint]
    Owner --> Settings[Visibility setting / server actions]
    Owner --> PrivatePage[Server-rendered owner inventory]
    PrivatePage --> PrivateCP[CP user API / authorization]
    Settings --> PrivateEdge[Authenticated my-servers Edge proxy]
    PrivateEdge --> PrivateCP[CP user API / authorization]
    PublicCP --> DB[(Server visibility)]
    PrivateCP --> DB
```

## API contract

Authenticated Join uses the merged [CP #143](https://github.com/Bannerlord-Coop-Team/BannerlordCoop.ControlPlane/pull/143) contract directly: `my-servers` items include `connectionIp: string | null` and `gamePorts: number[]`. The existing Edge proxy and website client retain these fields; both My Servers and the managed detail page format the assigned first game port, without assuming port 4200. This works without a `visibility` field or the new anonymous directory endpoint. Null/empty or omitted fields leave Join disabled. Stored endpoints do not prove the game is running, and existing running-state UI checks remain.

Visibility persistence and mutation use the authenticated API. The website public directory calls the separate anonymous integration below; an authenticated endpoint alone is not public consent or evidence that the required public backend route exists.

- Anonymous Edge `GET /functions/v1/public-servers?limit=100&cursor=...` calls only CP `POST /v1/public/control-plane`, operation `public-servers`, input `{cursor, limit}`. The normal version-1 correlated success envelope uses `result: {items, nextCursor}`. The Edge accepts cursors up to 2048 characters; the paired backend enforces its tighter 1024-character cursor limit. Page size is capped at 100 and game port arrays at 32. This does not alter the existing private API cursor limit.
- Each updated item includes `releaseChannel: "stable" | "nightly"`, `playerCount: number | null`, `playerCountExpiresAt: string | null`, and `passwordProtected: boolean`. The expiry is a UTC timestamp paired with a known count. The website and Edge request the boolean contract. The shared parser treats a legacy null as protected and rejects missing flags and other non-boolean values. Edge echoes `X-Public-Password-State: 1` for older clients without changing the response fields.
- Authenticated Edge `POST /functions/v1/my-servers` accepts action `set-server-visibility` with `serverId`, `visibility`, and `expectedUpdatedAt`, plus the caller's UUID `x-request-id`. It forwards the unchanged bearer to CP `/v1/user/control-plane`, operation `set-server-visibility`. CP #144 success is synchronous `{outcome: "updated" | "existing", serverId, visibility, updatedAt}` in the normal `result` envelope, not a job. The Edge and client require that exact result. The mounted setting retains the UUID and exact input across uncertain retries; a changed authoritative generation starts a new request. Success refreshes My Servers rather than treating an old replay receipt as current state. CP enforces durable idempotency and current ownership.
- The new public Edge function deliberately has `verify_jwt = false`; `my-servers` retains `verify_jwt = true`. Both reuse the existing `CONTROL_PLANE_ADMIN_URL` origin and `CONTROL_PLANE_WEB_ORIGINS` allowlist. No service-role key or user session is sent to the public endpoint.

## Verification and rollout

Required tests cover private-by-default persistence, unauthorized update rejection, private endpoint non-disclosure, public-to-private removal, strict public response projection, no-store responses, missing-field rejection, clipboard failures, and optimistic-concurrency failures. Public information already delivered to a browser cannot be recalled; no-store prevents intentional shared caching but is not a revocation mechanism for previously learned addresses.

Run `npx vitest run src/app/servers/onboarding-page.component.test.tsx` for directory streaming regressions. These hold authentication, account status, allocation, and display-name dependencies pending independently and require the public listing to arrive; account/allocation delays must also leave My Servers usable. They verify one inventory request and reject mismatched user/session tokens. This proves request independence, not a production latency target; measure when the actual lists become visible as well as total navigation time after deployment.

Verify the deployed website, Edge function, and control-plane routes separately before claiming live availability. Migration files, if required, are reviewed source changes only. Production deployment and live SQL are not part of this copy correction.
