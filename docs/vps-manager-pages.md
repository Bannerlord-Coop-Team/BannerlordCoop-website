# VPS Manager pages

`/admin/vps` shows vendor VPS inventory, orphans, run-rate, spend, account credit, invoices and the audit log read from the separate VPS Manager service (repo `BannerlordCoop.VpsManager`), and sends its writes: orders, VPS lifecycle actions and invoice payment.

AI agents read and order through `/api/mcp` instead; see [agent access](agent-access.md).

## How it reads

| Data | Source | Code |
| --- | --- | --- |
| Providers, inventory, expenses, invoices, invoice PDFs, account credit, audit log | VPS Manager, called from the browser with the admin's Supabase access token as bearer (API2) | `src/app/lib/vps-manager/http-reads.ts` |
| CP hosts and occupied slots | The existing browser `vps-hosts` control-plane admin read, without live data | `src/app/lib/vps-manager/control-plane-hosts.ts` |
| Registration (INV2) and orphans (INV3) | Joined in the browser by provider id + vendor id (case-insensitive); a provider whose list failed, is incomplete, loading or disabled flags none of its CP hosts as missing | `src/app/lib/vps-manager/inventory-join.ts` |
| Audit user names (UI7) | Server-side, only for the Audit tab: every `Admin` user's display name; unknown ids show raw | `src/app/lib/supabase/users.ts` (`listAdminNames`) |
| CSV export (EXP6) | Actual spend card only: built in the browser from the rows it shows; enabled once every read on the card has loaded | `src/app/lib/vps-manager/csv.ts` |
| Run-rate per occupied slot (EXP4), spend by month (EXP2) | Computed in the browser from the reads above | `src/app/lib/vps-manager/expenses.ts` |

- Access: the page requires the `Admin` role (UI1); the manager re-checks the token.
- Base URL: `NEXT_PUBLIC_VPS_MANAGER_URL`, default `https://vps-manager.bannerlordcoop.com`; an invalid value fails each card's read, not the page. Every request times out after 60 s (`http-client.ts`).
- Tabs: Status, Costs (run-rate, credit, spend, invoices), Inventory (orphans, then one card per provider), Orders (per ordering provider) and Audit, picked by `?view=` (default Status). Only the active tab's cards mount, so hidden tabs make no vendor reads.
- Each card owns its TanStack queries: own spinner, own error and retry, and on Refresh it keeps its rows with an "as of" time while re-reading with `refresh=true` (UI2, UI3, UI5). Cards that need the same read share one cache entry. The CP host list stays fresh for 5 minutes (CP admin read quota), so Refresh re-reads it only after that.
- Only enabled providers get cards; invoice cards only for providers declaring `invoices`, their PDF buttons only for `invoice_pdf`, and credit rows only for `account_balance` (PRV2, PRV3; `capabilities.ts`).
- Invoice PDFs and CSVs are handed to the browser from memory; nothing is cached or stored (BIL2).
- Shared with `vps-renewal-alert` (`supabase/functions/_shared/`):
  - `vps-manager-money.ts`: money as integer USD microcents, its USD text, cent rounding and owes-money rule.
  - `vps-manager-api.ts`: default manager URL, month ranges, which refusal code and request id are shown.
  - `registered-vps-inventory.ts`: `vps-hosts` paging scan, INV2 join key, registration lookup, CP host projection.
  - `control-plane-admin-protocol.ts`: the `control-plane-admin` send (request, bounded read, envelope decode).

## How it writes

| Write | Where | Shown when the provider declares | Guard |
| --- | --- | --- | --- |
| Order (ORD1–ORD6) | Orders tab: new-order card, then the orders card | `order` | Review of plan, region, first-term price and cycle |
| Cancel at term end, undo (TRM1) | Inventory row | `term_control`, `undo_cancel` | Cancel: typed VPS name (TRM3), refused for CP-registered VPSs or an unread CP host list (TRM2) |
| Reboot, rescue (TRM4) | Inventory row | `reboot`, `rescue` | Confirm step |
| Reinstall (TRM5) | Inventory row | `reinstall` | As cancel, plus an allowlisted image |
| Pay (BIL3) | Costs tab invoice row, unpaid with an amount due | `pay` | Typed amount due |

- Read-only (PRV3): while the provider status read reports `readOnly`, none of these controls show (`canWrite` in `capabilities.ts`); the orders list and invoice PDFs stay.
- Ports: `VpsManagerWrites` (`src/app/lib/vps-manager/types.ts`), implemented by `http-writes.ts` over the transport in `http-client.ts` that reads share; every write takes an optional reason (API8). Cards get the read, write, CP host and file-save ports from `VpsPortsContext` (`ports.ts`); failures are `VpsManagerError` with the API's closed code or a transport code; a problem with an unknown code reads as its HTTP status (`http-client.ts`).
- Lifecycle actions: `VPS_ACTIONS` (`vps-lifecycle.ts`), keyed by the audit `vps.<name>` suffix, holds each action's capability, label, outcome check and write; the audit log shows the same label.
- Keys (API4): one `Idempotency-Key` per intent (same action, target and body), reused on retry; a new one after the write applied or ended `outcome_unknown` (`manager-write.ts`). The confirm form stays open with its reason until the write applied, so a retry is the same intent (`WriteForm.tsx` holds the reason; its callers close it only once applied).
- Outcome (UI6): the card shows the write in progress, then re-reads the cards it affects with `refresh=true` (a payment also the account credit) after every response, a refusal included. After `outcome_unknown`, no response or a non-problem `5xx`, it says what to check in the re-read state; it never resends on its own.
- Live state (UI4): one poller per card, every 30 s with `refresh=true`, paused while the tab is hidden, for at most 30 minutes after the last follow or order change (`use-live-polling.ts`):
  - Orders card: while any order is not `ready`; re-reads the inventory after the orders so a newly ready order shows its IPv4 (ORD5; `orders.ts`).
  - Inventory card: while any VPS is `reinstalling` or a row follows its rescue, reboot from rescue or reinstall, with a reinstall's host keys (`use-inventory-follows.ts`, `vps-action-follow.ts`).
  - Not followed: a refused action, and a reinstall of a running VPS whose host keys could not be read first (TRM5).
  - Follows and write keys last only while their dashboard tab is shown (UI2).
- Ready orders show VPS id, IPv4 (from the inventory) and, on request, the scanned host key marked unverified (ORD5).
- A ready order placed without the fleet SSH key suggests a reinstall only while the CP has not registered its VPS; after that, CP onboarding reports a failed login and reinstall is refused (ORD2, TRM2; `suggestsFleetKeyReinstall` in `orders.ts`).

## Refreshing the API contract

`src/app/lib/vps-manager/api/schema.d.ts` is generated from the manager's served `/openapi.json` (the website listener's slice of its spec) and committed; its first line names the source. Builds never fetch the spec.

1. After a manager API change is deployed, run `npm run vps-manager:types`.
2. Run `npx tsc --noEmit`; type errors show where the website must follow the contract change.

- Source: `VPS_MANAGER_SPEC_URL`, default `https://vps-manager.bannerlordcoop.com/openapi.json`; it also takes a local manager URL (`http://127.0.0.1:<port>/openapi.json`) or a spec file path, for changes not deployed yet.
