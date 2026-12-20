# Repository contribution guidance

## Contracts shared with ControlPlane

This addendum applies only to payloads or operations this repository consumes
from or produces for ControlPlane. Keep Website's existing tests, CI and release
gates; use its native `npm test`, `npm run lint` and `npm run build` as applicable.

- Check the same sanitized, versioned fixture and provenance into both owning
  repos, with both tested heads, content digest and paired PR links. Use the
  [paired-fixture procedure](https://github.com/Bannerlord-Coop-Team/BannerlordCoop.ControlPlane/blob/main/docs/managed-hosting/qa-execution.md#cross-repo-contract-fixtures)
  for contract coordination.
- Execute the changed operation and capture exact requests and real responses
  for anything CP consumes or produces, including successful empty responses.
  For published objects, prove the consumer URL resolves to the publisher's
  exact public/private bucket and key and fetches the same bytes/digest.
- Until paired fixture validators land, require the relevant Website-native
  tests plus a manual check through both implementations. Paste exact commands,
  sanitized output, exit status, expected/actual result and `not proven: X`
  limits into the PR body. Name the owning paired fixture validators as the
  replacement when merged; a pending validator alone does not block this interim
  path. Preserve existing approval and deployment requirements.

## V2 server pages

- V2 pages live in `src/app/v2`, `src/app/api/v2`, `src/app/components/servers-v2` and `src/app/lib/control-plane-v2`, and talk only to Control Plane V2.
- When working on V2, never read, import or copy from the V1 server pages, components or libraries; lint refuses the imports.
- V2 behaviour comes from the BannerlordCoop.ControlPlaneV2 repo: its contracts, `REQUIREMENTS.md` and `docs/design/`.
- The live console is a WebSocket, which Next.js cannot accept, so `cloudflare-worker.mjs` (live) and `scripts/dev-server.mjs` (the local V2 environment) answer it in front of Next.js. The Worker sees every request of the live site: keep it tiny, and let it touch nothing else.
