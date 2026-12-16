# Server file transfers

The owner server page implements the unified **Saves, configs & backups** design.
Existing backup polling, restore confirmations, and retained request recovery
remain in `ManagedServerBackups`. Campaign and configuration transfers appear
above them, with a responsive two-card layout and native import review dialogs.

## Campaign selection and fresh campaigns

The Campaign save card lists every campaign registered for the server through the
control plane's `server-saves` owner operation (`my-servers` `GET ?resource=saves`),
marks the selected one, and lets owners and managers switch with `select-save`
(`POST { action: "select-save", serverId, saveId, expectedUpdatedAt }`). Imported
campaigns appear in this list; selecting one makes the next Start load it.
Owners and managers can delete inactive imported campaigns from the same list after entering
the exact campaign name; the packaged default and the selected campaign stay
protected, so the server always retains at least one campaign.

**New campaign** (`POST { action: "reset-campaign", serverId, expectedUpdatedAt }`)
queues the control plane's `reset-campaign` job after an explicit confirmation
dialog. The job purges every save in the runner slot, retires the campaign rows
and seeds the packaged default campaign again, leaving the server stopped with
the fresh campaign selected. Both changes require a stopped server with no other
job running; the card explains that and disables the buttons otherwise. New
campaign also stays disabled while the list is empty: a server that has never
started has no game installed on its slot, its first Start creates the campaign,
and the control plane refuses an earlier reset with `first_start_required`. Each
mutation carries a durable `x-request-id` so a retry after a lost response is
replayed rather than queued twice. While a reset is pending the card reads that
exact job through `GET ?resource=reset-campaign-status&serverId=<uuid>&jobId=<uuid>`
every five seconds, alongside refreshing the campaign list. Each read checks the
current authenticated account; the control plane checks current save-management
authority and the job's server/action binding. The result contains only
`serverId`, `jobId`, `state`, `errorCode` and `instruction`.

A retained runner that cannot safely seed a new campaign refuses before removing
any saves. The card asks the owner to create a General Help support ticket in
[our Discord](https://discord.gg/5vJzfz5Zzy) to request a runner update, then
request Reset Campaign again. Polling never submits another Reset. Other
terminal failures use fixed safe messages; private worker/runner diagnostics are
rejected. A successful job is reported even if the selected save ID is unchanged.

Website can deploy before the new control-plane method: only a structured,
nonretryable `invalid_request` or `operation_unavailable` falls back to observing
the campaign selection. Authorization, malformed responses and transport errors
do not mean the operation is unsupported. Polling ends after ten minutes with an
unconfirmed-outcome instruction, including when a read hangs. An account/server
change invalidates late reads. ORCH chooses the paired PR merge/deploy order;
neither PR authorizes a deployment. The shared fixture, source provenance and
exact-request captures are in `test/fixtures/campaign-reset/`; validate with
`npm run test:campaign-reset`. These isolated synthetic checks do not establish
deployed authentication, browser rendering or game/runtime behavior.

ControlPlane PR #297 and `docs/managed-hosting/web-admin.md`
describe the operations; `server-campaign-contract.ts` mirrors their shapes.

## War Sails campaigns

War Sails (NavalDLC) is fixed when a campaign is created: the dedicated server
refuses a save whose NavalDLC status disagrees with `modOptions.warSails`. So War
Sails is a property of the campaign, not a setting. The control plane derives
`modOptions.warSails` from the active save at Start; switching mode means switching
campaign (start a new one, import one, or select one). The cross-repo contract is
fixed; the website reads it before the control plane writes it, and every field is
optional so today's control plane keeps working:

- **Campaign list** items may carry `warSails: boolean | null` (the save header's
  label; `null` when unknown). The list shows a "War Sails" or "Classic" badge for
  `true` or `false` and nothing otherwise. Selecting a campaign whose label differs
  from the active campaign's notes that switching changes the mode (and that
  players must enable War Sails for a War Sails campaign).
- **Owner summary** may carry `warSailsCapable: boolean`, true only when the
  installed build can run War Sails (an image with War Sails and a Coop build
  with naval support, on any release channel). Only then does the "Start a new
  campaign?" dialog offer a Classic / War Sails choice (Classic by default).
- **New campaign** sends `warSails: true` only when War Sails is chosen. A Classic
  reset sends exactly the request it sent before (`{ action, serverId,
  expectedUpdatedAt }`); the Edge Function accepts an optional boolean `warSails`
  and forwards the key only when it is `true`. A build that cannot run War Sails
  refuses with `war_sails_unsupported`.
- **Launch failures** `war_sails_save_mismatch` and `war_sails_unsupported` are
  accepted as Start refusals, failed-Start codes and runtime-insight codes, and
  shown with localized owner copy.
- **Configuration** keeps `modOptions.warSails` in the contract, but the form has
  no War Sails field and every save (form or JSON) sends back the value it read.
  When the JSON view asks for the other value, a note under the editor says the
  campaign sets War Sails and how to switch (New campaign → War Sails, or a
  Classic campaign to turn it off). Imports never change it either.

## Inline configuration editing

The Configuration card edits the runner's native `server-config.json` and
`mod-config.json` directly through the control plane's `GET`/`POST /api/v1/config`
route (ControlPlane PR #163, `docs/managed-hosting/web-admin.md`). The `my-servers`
Edge Function proxies it as `GET ?resource=config&serverId=<uuid>&configPart=server|mod`
(a bodiless upstream GET) and `POST { action: "save-config", serverId, configPart,
expectedRevision, settings }` with a required durable `x-request-id`. The adapter's
unversioned success envelope and its read failures, which carry the adapter's own
request ID, are re-wrapped into the website envelope; mismatched write request IDs,
foreign file parts and unsupported fields are rejected as invalid responses.

- The form is the default editor; JSON shows `{ serverConfig, modConfig }` and
  validates on every keystroke. War Sails is shown read-only (see
  [War Sails campaigns](#war-sails-campaigns)); an edit to it is ignored. Both views share one draft, so switching never
  loses edits. Discard restores the last loaded values.
- Only the managed owner (`manage-settings`) loads and saves live files. Managers,
  support and administrators see the stored managed configuration read-only, and a
  failed live read keeps that read-only preview with an alert and a Reload control.
- Each file is saved separately with the SHA-256 revision returned by its last read
  or write. A conflict or runner failure asks for a reload before saving again.
  An unconfirmed response keeps the request ID so a retry replays instead of
  re-applying; a conflict or local rejection discards it.
- Settings apply on the next Start. The stored `managedConfig` from `getMyServerFiles`
  is not synchronized with the runner files by this route.
- `supabase/functions/_shared/server-configuration-contract.ts` mirrors the control
  plane's `direct-configuration.ts`; `server-configuration.ts` and
  `managed-server-config-actions.ts` carry the website side. Edge, action and
  component tests cover forwarding, validation, replay identity and the read-only
  states. Rollout requires the control plane route to be merged and deployed first;
  until then the owner card shows the load failure and the stored preview.

- Import a downloaded `.blcexport` or a `.sav` and its matching `.json` companion,
  up to 30 MiB combined, including up to 5 MiB for the companion `.json`.
  Both filenames must be simple basenames. The control plane also checks the
  size of the save and companion inside an archive.
  The stopped-server workflow validates the import and adds a separate campaign
  under a unique stable basename. It does not replace existing saves or select
  the imported campaign; selection remains a separate operation.
- Export the active campaign through a durable job and download its archive.
  Export downloads the current campaign’s latest completed on-disk save while
  the game keeps running. The runner retries an in-progress autosave and checks
  both files and the save directory for changes around the read. It never stops
  or starts the game for export. Adding an imported campaign still requires a
  stopped game because installation switches the managed data directory.
- Import `server-config.json` or `mod-config.json` individually, up to 64 KiB.
  The dialog explains what each file changes and where to find it, catches wrong
  file choices, and previews changes before confirmation. Native comments, BOM
  and trailing commas are accepted without making users edit the file.
  Missing settings and the other configuration section are preserved. New imports
  offer only these two individual files. Import is owner-only; settings apply on
  the next Start. Passwords, campaign paths and host settings are excluded.
- Export the current validated configuration as `BannerlordCoop-configuration.zip`,
  containing exactly `server-config.json` and `mod-config.json` at its root. Each
  file contains its corresponding native settings section, with no combined
  wrapper. Extract the ZIP, then import either JSON file individually. The page
  explains extraction and file selection; only already-pending combined imports
  retain recovery support. Managers can export this non-secret
  configuration and manage saves; they cannot import configuration settings.

Server actions revalidate the authenticated Supabase user against the page user
and forward the original bearer token to the existing `my-servers` Edge Function.
The control plane independently checks Discord identity, current ACL/capability,
server generation and request identity. The browser never receives a privileged
provider, storage, control-plane or service-role credential.

Transfers retain an exact UUID, server generation and file SHA-256 fingerprints
in account/server-scoped session storage before sending. No file bytes, config
contents or credentials are persisted in browser storage. A lost response keeps
that intent. Refresh/retry uses the same request and requires the same files;
polling is bounded to one minute and can be resumed explicitly. Confirmed
completion/rejection permits a new request. A server-action failure before the
first upstream submission also clears the intent so users can correct their
input. If a retry fails locally, the earlier uncertain intent remains saved.
Campaign names reject invisible control/format characters before review.
Storage failures pause transfers.
The existing backend validates archive shape, companion JSON and all config keys.

The dedicated Edge POST resource `file-transfer` accepts at most 42 MiB of JSON.
The Next server-action body allowance is 32 MiB to carry the 30 MiB multipart
pair. Each action applies its own format, count and size limits before encoding.
A correlated, nonretryable `413 payload_too_large` releases the submission so
the owner can select corrected files. A retryable `503 busy` triggers up to three
save-import retries using the original request ID and body and the server's
`Retry-After` delay. Save downloads allow 36 MiB
of JSON for at most 25 MiB of inline attachment data. Larger exports use the
existing expiring private download service. Responses are private/no-store and
read with streaming byte limits. Actual worker memory/timeout limits can reduce
usable maximum sizes; no production maximum-size transfer has been exercised.

`supabase/functions/_shared/managed-server-configuration.ts` mirrors the control
plane's `src/hosting/runner/contracts/managed-server-configuration.ts` exactly.
`server-file-contract.ts` and `configuration-file-import.ts` mirror their
control-plane lifecycle counterparts (with only import paths adjusted). Update both repositories together when that contract
changes; the authoritative backend always repeats validation.

## Rollout and validation

Requires the companion ControlPlane owner-file-transfers PR. Roll out the reviewed
backend and its explicit `/v1/user/files` TLS proxy allowlist entry first, then
`my-servers` Edge Function and this website. The proxy is a separately authorized
live configuration change. No deployment or merge was performed for this PR.
An unavailable backend disables transfer actions while backups remain visible.

Tests cover Edge forwarding/limits/validation, browser request retention and
permissions, bounded polling, configuration review, and authenticated actions.
Control-plane tests exercise HTTP through IPC, encrypted synthetic storage,
protective backup, import/export jobs, idempotency and authorization. These are
local synthetic checks, not real Bannerlord runtime evidence.

Screenshots are real Playwright captures of the implemented components in a
local Next development page with a fixed owner fixture, stopped game state,
Northern Campaign save and two backup rows. The preview route was temporary
and is not shipped. The outer management layout was taken from the actual
owner page, inspected at bannerlordcoop.com before implementation. No live
server operations or production transfers were performed.

- [Desktop](screenshots/server-files-desktop.png)
- [Configuration review dialog](screenshots/server-files-import.png)
- [Mobile](screenshots/server-files-mobile.png)


Individual files are sanitized before forwarding: passwords, connection ports,
save selection and launcher-only settings are excluded. Three newer native mod
options (battle size, player nameplates and joining battles while wounded) are
outside the current managed schema and are explicitly listed as not imported.
Other unrecognised settings are rejected with a plain-language error; users are
not asked to edit JSON. Native files with omitted settings preserve current
values instead of replacing them with defaults. Tests use captured shipped
native templates and verify section preservation through HTTP and IPC.

The updated [step-by-step import guide](screenshots/server-files-import-guide.png)
and [individual server-settings review](screenshots/server-files-import.png) are
real Playwright screenshots of the updated component in a local fixture page.

The non-disruptive transfer update has real Playwright captures from the
implemented component with a local fixture (no live server mutations):
[export enabled while running](screenshots/save-transfer-running.png) and
[separate-campaign import review](screenshots/save-transfer-review.png).
The temporary preview route is not included in the change.
