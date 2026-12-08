# VPS Manager pages

`/admin/vps` shows vendor VPS inventory, run-rate, spend and invoices read from the separate VPS Manager service (repo `BannerlordCoop.VpsManager`). Phase 1 is read-only: no write controls.

## How it reads

| Data | Source | Code |
| --- | --- | --- |
| Providers, inventory, expenses, invoices | VPS Manager, called from the browser with the admin's Supabase access token as bearer (API2) | `src/app/lib/vps-manager/http-reads.ts` |
| CP hosts and occupied slots | The existing browser `vps-hosts` control-plane admin read, without live data | `src/app/lib/vps-manager/control-plane-hosts.ts` |
| Registration (INV2) | Joined in the browser by provider id + vendor id (case-insensitive) | `src/app/lib/vps-manager/inventory-join.ts` |
| Run-rate per occupied slot (EXP4), spend by month (EXP2) | Computed in the browser from the reads above | `src/app/lib/vps-manager/expenses.ts` |

- Access: the page requires the `Admin` role (UI1); the manager re-checks the token.
- Base URL: `NEXT_PUBLIC_VPS_MANAGER_URL`, default `https://vps-manager.bannerlordcoop.com`; an invalid value fails each card's read, not the page. Reads time out after 60 s.
- Tabs: Status, Costs (run-rate, spend, invoices) and Inventory, picked by `?view=` (default Status). Only the active tab's cards mount, so hidden tabs make no vendor reads.
- Each card owns its TanStack queries: own spinner, own error and retry, and on Refresh it keeps its rows with an "as of" time while re-reading with `refresh=true` (UI2, UI3, UI5). Cards that need the same read share one cache entry. The CP host list stays fresh for 5 minutes (CP admin read quota), so Refresh re-reads it only after that.
- Only enabled providers get cards; invoice cards only for providers declaring `invoices` (PRV2, PRV3).
- Money arrives as integer USD microcents and is formatted only by `src/app/lib/vps-manager/money.ts`.

## Refreshing the API contract

`src/app/lib/vps-manager/api/schema.d.ts` is generated from the manager's served `/openapi.json` (the website listener's slice of its spec) and committed; its first line names the source. Builds never fetch the spec.

1. After a manager API change is deployed, run `npm run vps-manager:types`.
2. Run `npx tsc --noEmit`; type errors show where the website must follow the contract change.

- Source: `VPS_MANAGER_SPEC_URL`, default `https://vps-manager.bannerlordcoop.com/openapi.json`; it also takes a local manager URL (`http://127.0.0.1:<port>/openapi.json`) or a spec file path, for changes not deployed yet.
