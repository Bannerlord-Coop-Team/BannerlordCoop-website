import assert from "node:assert/strict";
import test from "node:test";
import {
    checkVpsAlerts, createVpsRenewalAlertHandler, vpsAlertMessage,
    type AlertInvoice, type AlertVps, type ProviderAlertRead, type VpsAlertCheck, type VpsAlertInputs,
} from "../_shared/vps-renewal-alert.ts";
import { parseInventory, parseInvoices, parseProviders } from "../_shared/vps-renewal-parse.ts";
import { createVpsAlertLoader } from "../_shared/vps-renewal-sources.ts";
import { CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES } from "../_shared/control-plane-admin-protocol.ts";
import type { HostingAdminVpsHost } from "../../../src/app/lib/control-plane/types.ts";
import type { components } from "../../../src/app/lib/vps-manager/api/schema";
import { listedVps, providerStatus, vpsList } from "../../../src/app/lib/vps-manager/test-fixtures.ts";

const syncSecret = "scheduler-secret-for-fixtures";
const now = new Date("2026-10-11T14:00:00.000Z");
const USD = 100_000_000;
const DAY = 24 * 60 * 60_000;
const envelope = { from: "admin@bannerlordcoop.com", fromName: "Bannerlord Co-op", recipients: ["ops@example.com"] };
const footer = "No action was taken automatically. Cancel or renew a VPS, or pay an invoice, in the vendor's panel or on /admin/vps.";

/** A synthetic auto-renewing VPS renewing in three days unless overridden. */
function vps(id: string, overrides: Partial<AlertVps> = {}): AlertVps {
    return { id, name: id, nextRenewalAt: "2026-10-14T14:00:00.000Z", autoRenew: true, cancellationPending: false, ...overrides };
}

/** A synthetic unpaid invoice due on `dueOn`. */
function invoice(number: string, dueOn: string | null, overrides: Partial<AlertInvoice> = {}): AlertInvoice {
    return { number, dueOn, status: "unpaid", amountDueMicrocents: 12 * USD, ...overrides };
}

/** A provider "alpha" with the given reads. */
function alpha(inventory: ProviderAlertRead["inventory"], invoices: ProviderAlertRead["invoices"] = "not_declared"): ProviderAlertRead {
    return { providerId: "alpha", displayName: "Alpha", inventory, invoices };
}

/** Builds a scheduler request to the function with the given key and method. */
function scheduled(key = syncSecret, method = "POST") {
    return new Request("https://example.test/functions/v1/vps-renewal-alert", { method, headers: { "x-patreon-sync-key": key } });
}

test("TRM6: alerts on unregistered or slot-free VPSs renewing within 5 days with auto-renew not off, or with an unknown renewal date", () => {
    const check = checkVpsAlerts({
        providers: [alpha({ complete: true, items: [
            vps("unregistered"),
            vps("IDLE"),
            vps("in-use"),
            vps("cancelling", { cancellationPending: true }),
            vps("manual", { autoRenew: false }),
            vps("edge", { nextRenewalAt: "2026-10-16T14:00:00.000Z", autoRenew: null }),
            vps("later", { nextRenewalAt: "2026-10-16T14:00:00.001Z" }),
            vps("unknown-date", { nextRenewalAt: null, autoRenew: false }),
        ] })],
        hosts: [
            { providerId: "alpha", vendorId: "idle", occupiedSlots: 0 },
            { providerId: "alpha", vendorId: "in-use", occupiedSlots: 1 },
            { providerId: "beta", vendorId: "unregistered", occupiedSlots: 1 },
        ],
    }, now);

    assert.deepEqual(check.renewals.map((alert) => [alert.id, alert.usage]), [
        ["unregistered", "unregistered"], ["IDLE", "idle"], ["edge", "unregistered"], ["unknown-date", "unregistered"],
    ]);
    assert.deepEqual(check.warnings, []);
});

test("TRM6: alerts on each invoice that still owes money after its due date", () => {
    const check = checkVpsAlerts({ providers: [alpha({ complete: true, items: [] }, [
        invoice("past-due", "2026-10-10"),
        invoice("due-today", "2026-10-11"),
        invoice("overdue-status", null, { status: "overdue" }),
        invoice("paid", "2026-09-01", { status: "paid", amountDueMicrocents: 0 }),
        invoice("unpaid-nothing-due", "2026-10-01", { amountDueMicrocents: 0 }),
        invoice("cancelled", "2026-10-01", { status: "cancelled" }),
        invoice("no-due-date", null),
    ])], hosts: [] }, now);

    assert.deepEqual(check.invoices.map((alert) => alert.number), ["past-due", "overdue-status"]);
});

test("TRM6: failed, incomplete or empty reads become warnings, and an unreadable CP list checks no renewal but still lists overdue invoices", () => {
    const partial = checkVpsAlerts({ providers: [
        alpha({ complete: false, items: [vps("listed")] }, "failed"),
        { providerId: "beta", displayName: "Beta", inventory: "failed", invoices: [invoice("past-due", "2026-10-10")] },
    ], hosts: "unreadable" }, now);
    const managerDown = checkVpsAlerts({ providers: "unreadable", hosts: [] }, now);
    const noProviders = checkVpsAlerts({ providers: [], hosts: [] }, now);

    assert.deepEqual([partial.renewals, partial.invoices.map((alert) => alert.number)], [[], ["past-due"]]);
    assert.deepEqual(partial.warnings, [
        "The control plane host list could not be read, so no VPS renewal was checked.",
        "Alpha: the vendor listed VPSs without a usable id; they were not checked.",
        "Alpha: invoices could not be read.",
        "Beta: the VPS inventory could not be read.",
    ]);
    assert.deepEqual(managerDown, { renewals: [], invoices: [], warnings: [
        "The VPS Manager could not be read, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.",
    ] });
    assert.deepEqual(noProviders.warnings, ["The VPS Manager lists no enabled provider, so no VPS or invoice was checked."]);
    assert.deepEqual([...checkVpsAlerts("sign_in_refused", now).warnings, ...checkVpsAlerts("sign_in_failed", now).warnings], [
        "Supabase refused the alert administrator's sign-in, so no VPS or invoice was checked. Check VPS_RENEWAL_ALERT_EMAIL and VPS_RENEWAL_ALERT_PASSWORD.",
        "The alert administrator could not sign in, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.",
    ]);
});

test("TRM6: the email leads with warnings, then lists renewing VPSs and overdue invoices", () => {
    const check: VpsAlertCheck = {
        warnings: ["Alpha: invoices could not be read."],
        renewals: [
            { ...vps("vps-1", { name: "Web 1" }), providerName: "Alpha", usage: "idle" },
            { ...vps("vps-2", { nextRenewalAt: null, autoRenew: null }), providerName: "Alpha", usage: "unregistered" },
        ],
        invoices: [{ ...invoice("INV-7", "2026-10-01", { amountDueMicrocents: 123_449_500_000 }), providerName: "Beta" }],
    };
    const message = vpsAlertMessage(check, now, envelope);

    assert.equal(message.subject, "[BannerlordCoop] VPS renewals and invoices could not be fully verified");
    assert.deepEqual(message.to, ["ops@example.com"]);
    assert.equal(message.text, [
        "WARNING: Alpha: invoices could not be read.",
        "",
        "These VPSs have no occupied control-plane slot and renew within 5 days or have an unknown renewal date:",
        "",
        "- Alpha vps-1 (Web 1) | renews 2026-10-14T14:00:00.000Z (in 3 day(s)) | auto-renews | registered, no occupied slot",
        "- Alpha vps-2 (vps-2) | renewal unknown | renewal mode unknown | not registered in the control plane",
        "",
        "These invoices are unpaid past their due date:",
        "",
        "- Beta invoice INV-7 | due 2026-10-01 | $1,234.50 owed",
        "",
        footer,
    ].join("\n"));
    assert.equal(vpsAlertMessage({ ...check, warnings: [] }, now, envelope).subject, "[BannerlordCoop] 2 unused VPS(es) renewing, 1 overdue invoice(s)");
});

test("TRM6: an incomplete inventory still alerts on the renewing VPSs it lists, beside its warning", () => {
    const check = checkVpsAlerts({ providers: [alpha({ complete: false, items: [vps("listed")] })], hosts: [] }, now);

    assert.deepEqual([check.renewals.map((alert) => alert.id), check.warnings], [["listed"], ["Alpha: the vendor listed VPSs without a usable id; they were not checked."]]);
});

test("TRM6: the email words time left as within 24 hours below a day, whole days from a day, and passed once due", () => {
    const renewingIn = (milliseconds: number) => new Date(now.valueOf() + milliseconds).toISOString();
    const renewals = [DAY - 1, DAY, -1].map((offset) => ({ ...vps(`vps${offset}`, { nextRenewalAt: renewingIn(offset) }), providerName: "Alpha", usage: "idle" as const }));
    const lines = vpsAlertMessage({ warnings: [], renewals, invoices: [] }, now, envelope).text.split("\n").filter((line) => line.startsWith("- "));

    assert.deepEqual(lines.map((line) => line.split(" | ")[1]), [
        "renews 2026-10-12T13:59:59.999Z (within 24 hours)", "renews 2026-10-12T14:00:00.000Z (in 1 day(s))", "renews 2026-10-11T13:59:59.999Z (date has passed)",
    ]);
});

/** A fake Supabase, manager and control-plane-admin that records each request and answers from the routes. */
function fakeServices(routes: Record<string, (request: Request) => Response | Promise<Response>>) {
    const requests: Request[] = [];
    const fetcher = (async (input: string | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push(request);
        const url = new URL(request.url);
        const route = routes[`${url.origin}${url.pathname}`];
        return route ? route(request.clone()) : new Response("not found", { status: 404 });
    }) as typeof fetch;
    return { fetcher, requests };
}

type Schemas = components["schemas"];
type CpHostRow = Pick<HostingAdminVpsHost, "provider" | "name" | "occupiedSlots">;
const SUPABASE = "https://project.example.com";
const MANAGER = "https://vps-manager.example.com";
const PROVIDER = "ovhcloud-vps";
const REQUEST_ID = "3f2c8a8e-4b1d-4c3e-9a7f-2d5e6b7c8d9e";
const sourceOptions = { supabaseUrl: SUPABASE, publishableKey: "publishable-key", managerUrl: MANAGER, credentials: { email: "alerts@example.com", password: "synthetic-password" } };
const OCCUPIED_SLOT: CpHostRow["occupiedSlots"][number] = {
    slotIndex: 0, gamePort: 7210, serverId: "server-1", displayName: "Server", ownerDiscordUserId: "0", operationState: "running",
};

/** A manager invoice body; `satisfies` ties the fake to the generated manager contract, so a renamed field fails typecheck. */
function invoiceBody(number: string, status: Schemas["InvoiceStatus"]) {
    return {
        providerId: PROVIDER, id: number, number, issuedOn: "2026-09-01", dueOn: "2026-10-01", status, vpsIds: [],
        amount: { amountMicrocents: USD, currency: "USD" }, amountDue: { amountMicrocents: USD, currency: "USD" },
    } satisfies Schemas["Invoice"];
}

/** The routes for a signed-in run whose CP host list is one page with the given hosts. */
function signedInRoutes(hosts: CpHostRow[]) {
    return {
        [`${SUPABASE}/auth/v1/token`]: () => Response.json({ access_token: "alert-token" }),
        [`${SUPABASE}/auth/v1/logout`]: () => new Response(null, { status: 204 }),
        [`${SUPABASE}/functions/v1/control-plane-admin`]: async (request: Request) => {
            const { requestId } = await request.json() as { requestId: string };
            return Response.json({ version: 1, requestId, ok: true, result: { hosts, nextCursor: null, liveDataIncluded: false } });
        },
    };
}

/** Runs the loader against the fake services, returning what it read, the requests and the log. */
async function loadCapturing(routes: Parameters<typeof fakeServices>[0]) {
    const { fetcher, requests } = fakeServices(routes);
    const logged: string[] = [];
    const inputs = await createVpsAlertLoader({ ...sourceOptions, fetch: fetcher, log: (line) => logged.push(line) })(now);
    return { inputs, requests, logged };
}

test("API2: the alert signs in as its admin user, reads the manager and every CP host page with that token, then signs out", async () => {
    const pagesByStoredAfter = new Map<string | null, { hosts: CpHostRow[]; nextCursor: string | null }>([
        [null, { hosts: [{ provider: PROVIDER, name: "vps-0", occupiedSlots: [OCCUPIED_SLOT] }], nextCursor: "page-2" }],
        ["page-2", { hosts: [{ provider: PROVIDER, name: "vps-1", occupiedSlots: [] }], nextCursor: null }],
    ]);
    const { fetcher, requests } = fakeServices({
        ...signedInRoutes([]),
        [`${MANAGER}/v1/providers`]: () => Response.json({ asOf: now.toISOString(), readOnly: false, items: [
            providerStatus(PROVIDER, ["billing", "invoices"]),
        ] } satisfies Schemas["ProviderStatusList"]),
        [`${MANAGER}/v1/providers/${PROVIDER}/vps`]: () => Response.json(vpsList(PROVIDER, ["vps-1"]) satisfies Schemas["VpsList"]),
        [`${MANAGER}/v1/providers/${PROVIDER}/invoices`]: () => Response.json({
            providerId: PROVIDER, asOf: now.toISOString(), from: "2024-11", to: "2026-10", items: [invoiceBody("INV-1", "unpaid")],
        } satisfies Schemas["InvoiceList"]),
        [`${SUPABASE}/functions/v1/control-plane-admin`]: async (request) => {
            const { requestId, operation, input } = await request.json() as { requestId: string; operation: string; input: { storedAfter: string | null } };
            assert.equal(operation, "vps-hosts");
            return Response.json({ version: 1, requestId, ok: true, result: { ...pagesByStoredAfter.get(input.storedAfter), liveDataIncluded: false } });
        },
    });

    const inputs = await createVpsAlertLoader({ ...sourceOptions, fetch: fetcher })(now);

    assert.ok(typeof inputs === "object");
    assert.deepEqual(inputs.hosts, [{ providerId: PROVIDER, vendorId: "vps-0", occupiedSlots: 1 }, { providerId: PROVIDER, vendorId: "vps-1", occupiedSlots: 0 }]);
    assert.deepEqual(inputs.providers, [{ providerId: PROVIDER, displayName: PROVIDER,
        inventory: { complete: true, items: [{ id: "vps-1", name: "vps-1", nextRenewalAt: null, autoRenew: null, cancellationPending: null }] },
        invoices: [{ number: "INV-1", dueOn: "2026-10-01", status: "unpaid", amountDueMicrocents: USD }] }]);
    assert.deepEqual(await requests[0].json(), { email: "alerts@example.com", password: "synthetic-password" });
    assert.ok(requests.slice(1).every((request) => request.headers.get("authorization") === "Bearer alert-token"));
    assert.ok(requests.some((request) => request.url === `${MANAGER}/v1/providers/${PROVIDER}/invoices?from=2024-11&to=2026-10`));
    assert.equal(requests.at(-1)?.url, `${SUPABASE}/auth/v1/logout?scope=local`);
});

test("TRM6: a provider whose read fails is marked failed and logged with the manager's problem code and request id, while other providers and the CP hosts are still read", async () => {
    const { inputs, logged } = await loadCapturing({
        ...signedInRoutes([{ provider: PROVIDER, name: "gamma-1", occupiedSlots: [] }]),
        [`${MANAGER}/v1/providers`]: () => Response.json({ asOf: now.toISOString(), readOnly: false, items: [
            providerStatus("alpha", ["billing", "invoices"]), providerStatus("gamma"),
        ] }),
        [`${MANAGER}/v1/providers/alpha/vps`]: () => Response.json({ code: "vendor_unavailable", requestId: REQUEST_ID, title: "Vendor said no" }, {
            status: 502, headers: { "content-type": "application/problem+json" },
        }),
        [`${MANAGER}/v1/providers/alpha/invoices`]: () => Response.json({ items: [] }),
        [`${MANAGER}/v1/providers/gamma/vps`]: () => Response.json(vpsList("gamma", ["gamma-1"])),
    });

    assert.ok(typeof inputs === "object");
    assert.deepEqual((inputs.providers as ProviderAlertRead[]).map((provider) => [provider.displayName, provider.inventory === "failed", provider.invoices]), [
        ["alpha", true, []], ["gamma", false, "not_declared"],
    ]);
    assert.deepEqual(inputs.hosts, [{ providerId: PROVIDER, vendorId: "gamma-1", occupiedSlots: 0 }]);
    assert.deepEqual(logged, [`vps-renewal-alert alpha inventory failed: VPS Manager answered 502 (vendor_unavailable, request ${REQUEST_ID})`]);
});

test("TRM6: a failed provider list leaves the CP host list read and still signs out", async () => {
    const { inputs, requests, logged } = await loadCapturing({
        ...signedInRoutes([{ provider: PROVIDER, name: "vps-1", occupiedSlots: [] }]),
        [`${MANAGER}/v1/providers`]: () => Response.json({ code: "internal" }, { status: 500 }),
    });

    assert.deepEqual(inputs, { providers: "unreadable", hosts: [{ providerId: PROVIDER, vendorId: "vps-1", occupiedSlots: 0 }] });
    assert.equal(requests.at(-1)?.url, `${SUPABASE}/auth/v1/logout?scope=local`);
    assert.deepEqual(logged, ["vps-renewal-alert VPS Manager provider list failed: VPS Manager answered 500 (internal)"]);
});

test("TRM6: a refused or unreadable CP host list leaves the provider list read, still signs out and logs the refusal's code or why the reply was unread", async () => {
    const refusals: Array<[Response, string]> = [
        [Response.json({ ok: false, error: { code: "control_plane_unavailable", message: "down", retryable: true } }, { status: 503 }), "control_plane_unavailable: down"],
        [new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }), "invalid_response: The control plane response could not be read (HTTP 502, content_type). (Invalid JSON response)"],
        [Response.json({ padding: "x".repeat(CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES) }), "response_too_large: The control plane response was too large."],
    ];
    for (const [refusal, detail] of refusals) {
        const { inputs, requests, logged } = await loadCapturing({
            ...signedInRoutes([]),
            [`${MANAGER}/v1/providers`]: () => Response.json({ asOf: now.toISOString(), readOnly: false, items: [] }),
            [`${SUPABASE}/functions/v1/control-plane-admin`]: () => refusal,
        });

        assert.deepEqual([inputs, requests.at(-1)?.url], [{ providers: [], hosts: "unreadable" }, `${SUPABASE}/auth/v1/logout?scope=local`]);
        assert.deepEqual(logged, [`vps-renewal-alert control plane host list failed: ${detail}`]);
    }
});

test("TRM6: the provider list keeps enabled rows, names a row without a usable id or display name, and notes declared invoices", () => {
    assert.deepEqual(parseProviders({ items: [
        { ...providerStatus("alpha", ["invoices"]), displayName: "Alpha" }, { ...providerStatus("gamma"), id: "", displayName: "" },
        { ...providerStatus("beta"), displayName: "" }, providerStatus("off", ["invoices"], false),
    ] }), [
        { providerId: "alpha", displayName: "Alpha", declaresInvoices: true },
        { providerId: null, displayName: "A provider without a usable id", declaresInvoices: false },
        { providerId: "beta", displayName: "beta", declaresInvoices: false },
    ]);
});

test("TRM6: the parsers refuse an unknown invoice status or an unparseable renewal time instead of hiding the row", () => {
    // Fails typecheck when the alert's hand-kept `INVOICE_STATUSES` drift from the generated `InvoiceStatus` (BIL1).
    const statusesMatch: [Schemas["InvoiceStatus"], AlertInvoice["status"]] extends [AlertInvoice["status"], Schemas["InvoiceStatus"]] ? true : never = true;
    assert.ok(statusesMatch);
    const vpsRow = listedVps("beta", "beta-1", null);
    assert.throws(() => parseInvoices({ items: [{ ...invoiceBody("INV-9", "unpaid"), status: "disputed" }] }), /invoice status is invalid/u);
    assert.throws(() => parseInventory({ complete: true, items: [{ ...vpsRow, billing: { ...vpsRow.billing, nextRenewalAt: "soon" } }] }), /VPS renewal time is invalid/u);
});

test("TRM6: a sign-in GoTrue refuses (400) or fails (503) is reported as such, logged with GoTrue's error code, without reading the manager or the CP", async () => {
    const answers = [[400, "invalid_credentials", "sign_in_refused"], [503, "unexpected_failure", "sign_in_failed"]] as const;
    for (const [status, errorCode, outcome] of answers) {
        const { inputs, requests, logged } = await loadCapturing({
            [`${SUPABASE}/auth/v1/token`]: () => Response.json({ code: status, error_code: errorCode, msg: "Synthetic" }, { status }),
        });

        assert.deepEqual([inputs, requests.length], [outcome, 1]);
        assert.deepEqual(logged, [`vps-renewal-alert sign-in failed: Supabase sign-in answered ${status} (${errorCode})`]);
    }
});

test("the handler rejects a missing, short or oversized scheduler secret at creation", () => {
    const options = { now: () => now, load: async (): Promise<VpsAlertInputs> => ({ providers: [], hosts: [] }), alert: async () => undefined };
    for (const bad of ["", "x".repeat(15), "x".repeat(4097)]) {
        assert.throws(() => createVpsRenewalAlertHandler({ ...options, syncSecret: bad }), /invalid_vps_renewal_sync_secret/u);
    }
});

test("TRM6: the handler authenticates the scheduler, reads with its own time, emails only when there is something to report and reports failed delivery", async () => {
    const sent: VpsAlertCheck[] = [];
    const loadedAt: Date[] = [];
    let inputs: VpsAlertInputs = { providers: [alpha({ complete: true, items: [vps("in-use")] })], hosts: [{ providerId: "alpha", vendorId: "in-use", occupiedSlots: 1 }] };
    const handler = createVpsRenewalAlertHandler({
        syncSecret, now: () => now, load: async (at) => { loadedAt.push(at); return inputs; }, alert: async (check) => { sent.push(check); },
    });

    assert.equal((await handler(scheduled("wrong-secret"))).status, 401);
    assert.equal((await handler(scheduled(syncSecret, "GET"))).status, 405);
    assert.deepEqual(await (await handler(scheduled())).json(), { code: "checked", renewals: 0, invoices: 0, verified: true });
    assert.deepEqual([sent.length, loadedAt], [0, [now]]);
    inputs = { providers: "unreadable", hosts: "unreadable" };
    assert.deepEqual(await (await handler(scheduled())).json(), { code: "checked", renewals: 0, invoices: 0, verified: false });
    assert.equal(sent.length, 1);

    const logged: string[] = [];
    const failing = createVpsRenewalAlertHandler({
        syncSecret, now: () => now, load: async () => inputs, alert: async () => { throw new Error("smtp unavailable"); }, log: (line) => logged.push(line),
    });
    assert.equal((await failing(scheduled())).status, 503);
    assert.match(logged.join(), /^VPS renewal alert could not be delivered: Error: smtp unavailable\n\s+at /u);
});

test("TRM6: a loader that throws is logged and still emails a warning instead of failing silently", async () => {
    const sent: VpsAlertCheck[] = [];
    const logged: string[] = [];
    const handler = createVpsRenewalAlertHandler({
        syncSecret, now: () => now, load: async () => { throw new Error("loader bug"); }, alert: async (check) => { sent.push(check); }, log: (line) => logged.push(line),
    });

    const body = await (await handler(scheduled())).json();

    assert.deepEqual(body, { code: "checked", renewals: 0, invoices: 0, verified: false });
    assert.deepEqual(sent.map((check) => check.warnings), [[
        "The alert could not read its sources, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.",
    ]]);
    assert.match(logged.join(), /^VPS renewal alert sources could not be read: Error: loader bug\n\s+at /u);
});
