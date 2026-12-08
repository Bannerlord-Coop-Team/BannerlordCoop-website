import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Capability, ControlPlaneHostReads, ProviderStatus, VpsList, VpsManagerReads } from "@/app/lib/vps-manager/types";
import type { AdminName } from "@/app/lib/vps-manager/audit";
import { VpsManagerError } from "@/app/lib/vps-manager/http-reads";
import { VpsDashboard } from "./VpsDashboard";
import { createVpsQueryClient } from "./VpsManagerPage";
import { VpsReadsContext } from "./use-reads";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const AS_OF = "2026-12-01T10:00:00.000Z";

/** An enabled provider, by default without invoices, so only inventory and expense cards read it. */
function provider(id: string, displayName: string, capabilities: Capability[] = ["billing"]): ProviderStatus {
    return {
        id, displayName, enabled: true, capabilities, imageIds: [],
        health: { state: "ok", lastSuccessAt: null, lastFailureAt: null, lastFailureCode: null, lastAuthFailureAt: null, failureCount: 0 },
    };
}

/** A one-VPS inventory whose VPS is named after the provider. */
function inventory(providerId: string, name: string): VpsList {
    return {
        providerId, asOf: AS_OF, complete: true, listedCount: 1,
        items: [{
            providerId, id: name, name, region: null, ipv4: null, hostname: null, vCpu: null, ramMiB: null, diskGiB: null,
            planId: null, createdAt: null, status: "running",
            billing: { source: null, price: null, cycle: null, nextRenewalAt: null, autoRenew: null, cancellationPending: null },
        }],
    };
}

type Spy = ReturnType<typeof vi.fn>;

/** A fake manager whose every read succeeds; tests override `listVps` and count the per-tab vendor reads. */
function fakeManager(): VpsManagerReads & { listProviders: Spy; listVps: Spy; getExpenses: Spy; getProviderHealth: Spy; listInvoices: Spy; getInvoicePdf: Spy; listAuditEvents: Spy } {
    return {
        listProviders: vi.fn(async () => ({ asOf: AS_OF, readOnly: false, items: [provider("alpha", "Alpha"), provider("beta", "Beta")] })),
        getProviderHealth: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, health: provider(providerId, providerId).health, credentialExpiresAt: null })),
        listVps: vi.fn(async (providerId: string) => inventory(providerId, `${providerId}-1`)),
        getExpenses: vi.fn(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, runRate: [], actual: [] })),
        listInvoices: vi.fn(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, items: [] })),
        getInvoicePdf: vi.fn(async () => ({ blob: new Blob(["%PDF"]), filename: "INV-1.pdf" })),
        getBalance: async (providerId) => ({ providerId, asOf: AS_OF, credit: { amountMicrocents: 25 * 100_000_000, currency: "USD" } }),
        listAuditEvents: vi.fn(async () => ({ items: [], nextCursor: null })),
    };
}

const controlPlane: ControlPlaneHostReads = { listHosts: async () => [{ providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 1 }] };
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Renders the dashboard's `view` tab around the given manager and waits for the first reads to settle. */
async function render(manager: VpsManagerReads, view?: string, { admins = null, hosts = controlPlane }: { admins?: AdminName[] | null; hosts?: ControlPlaneHostReads } = {}) {
    await act(async () => root.render(
        <QueryClientProvider client={createVpsQueryClient()}>
            <VpsReadsContext value={{ manager, controlPlane: hosts }}><VpsDashboard view={view} admins={admins} /></VpsReadsContext>
        </QueryClientProvider>,
    ));
    await settle();
}

/** Lets pending reads resolve and React commit their results. */
async function settle() {
    for (let round = 0; round < 5; round++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** The card section with this accessible name. */
function card(name: string): HTMLElement {
    const section = container.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
    if (section === null) throw new Error(`No card named ${name}`);
    return section;
}

/** Whether a card or section with this accessible name is mounted. */
function mounted(name: string): boolean {
    return container.querySelector(`section[aria-label="${name}"]`) !== null;
}

/** The labels of the tabs marked as the current page. */
function activeTabs(): string[] {
    return [...container.querySelectorAll('nav[aria-label="VPS Manager"] a[aria-current="page"]')].map((link) => link.textContent?.trim() ?? "");
}

/** Clicks the first button in an element whose text matches. */
async function click(scope: HTMLElement, text: string) {
    const button = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text));
    if (!button) throw new Error(`No ${text} button`);
    await act(async () => button.click());
}

it("UI3: a failed inventory card shows its own error and retry while other cards keep their data", async () => {
    const manager = fakeManager();
    let betaFails = true;
    manager.listVps.mockImplementation(async (providerId: string) => {
        if (providerId === "beta" && betaFails) throw new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
        return inventory(providerId, `${providerId}-1`);
    });
    await render(manager, "inventory");
    betaFails = false;

    expect(card("Alpha inventory").textContent).toContain("alpha-1");
    expect(card("Alpha inventory").textContent).toContain("Registered (1 occupied)");
    expect(card("Alpha inventory").querySelector('[role="alert"]')).toBeNull();
    expect(card("Beta inventory").querySelector('[role="alert"]')?.textContent).toContain("vendor_unavailable");

    await click(card("Beta inventory"), "Retry");
    await settle();

    expect(card("Beta inventory").querySelector('[role="alert"]')).toBeNull();
    expect(card("Beta inventory").textContent).toContain("Not registered");
});

it("UI5: Refresh re-reads with refresh=true and keeps the loaded rows visible with a refresh indicator", async () => {
    const manager = fakeManager();
    await render(manager, "inventory");
    let finish: (list: VpsList) => void = () => undefined;
    manager.listVps.mockImplementationOnce(() => new Promise<VpsList>((resolve) => { finish = resolve; }));

    await click(card("Alpha inventory"), "Refresh");
    await settle();

    expect(manager.listVps).toHaveBeenLastCalledWith("alpha", true, expect.any(AbortSignal));
    expect(card("Alpha inventory").textContent).toContain("alpha-1");
    expect(card("Alpha inventory").textContent).toContain("Refreshing");
    expect(card("Alpha inventory").textContent).toContain("As of");
    await act(async () => finish(inventory("alpha", "alpha-2")));
    await settle();
    expect(card("Alpha inventory").textContent).toContain("alpha-2");
});

it.each([undefined, "unknown"])("a missing or unknown view (%s) opens the Status tab and reads no costs or inventory", async (view) => {
    const manager = fakeManager();
    await render(manager, view);

    expect(activeTabs()).toEqual(["Status"]);
    expect(mounted("Provider status")).toBe(true);
    expect([mounted("Costs"), mounted("Inventory")]).toEqual([false, false]);
    expect([manager.getExpenses, manager.listVps].map((read) => read.mock.calls.length)).toEqual([0, 0]);
});

// Providers read per tab: [health, expenses, inventory]; run-rate needs each provider's inventory.
it.each([
    { view: "costs", tab: "Costs", reads: [0, 2, 2] },
    { view: "inventory", tab: "Inventory", reads: [0, 0, 2] },
])("?view=$view selects the $tab tab and mounts only its cards, so other tabs make no vendor reads", async ({ view, tab, reads }) => {
    const manager = fakeManager();
    await render(manager, view);

    expect(activeTabs()).toEqual([tab]);
    expect(["Provider status", "Costs", "Inventory"].filter(mounted)).toEqual([tab]);
    expect([manager.getProviderHealth, manager.getExpenses, manager.listVps].map((read) => new Set(read.mock.calls.map(([id]) => id)).size)).toEqual(reads);
});

/** Serves Alpha with the given capabilities and Beta without extras. */
function withAlphaCapabilities(manager: ReturnType<typeof fakeManager>, capabilities: Capability[]) {
    manager.listProviders.mockResolvedValue({ asOf: AS_OF, readOnly: false, items: [provider("alpha", "Alpha", ["billing", ...capabilities]), provider("beta", "Beta", ["billing", "invoices"])] });
}

it("BIL4: the Costs tab shows account credit only for providers declaring account_balance", async () => {
    const manager = fakeManager();
    withAlphaCapabilities(manager, ["account_balance"]);
    await render(manager, "costs");

    expect(card("Account credit").textContent).toContain("Alpha");
    expect(card("Account credit").textContent).toContain("$25.00");
    expect(card("Account credit").textContent).not.toContain("Beta");
});

it("BIL2: invoice rows offer a PDF download only for providers declaring invoice_pdf, read through the manager", async () => {
    const manager = fakeManager();
    withAlphaCapabilities(manager, ["invoices", "invoice_pdf"]);
    manager.listInvoices.mockImplementation(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, items: [{
        providerId, id: `${providerId}-inv`, number: `${providerId.toUpperCase()}-1`, issuedOn: "2026-11-01", dueOn: "2026-11-15",
        amount: { amountMicrocents: 0, currency: "USD" }, amountDue: { amountMicrocents: 0, currency: "USD" }, status: "paid", vpsIds: [],
    }] }));
    const pdf = new Blob(["%PDF"]);
    manager.getInvoicePdf.mockResolvedValue({ blob: pdf, filename: "INV-1.pdf" });
    const createObjectURL = vi.fn(() => "blob:invoice");
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
    let savedAs = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { savedAs = this.download; });
    await render(manager, "costs");
    const alphaInvoices = container.querySelector<HTMLElement>('section[aria-label^="Alpha invoices"]')!;
    const betaInvoices = container.querySelector<HTMLElement>('section[aria-label^="Beta invoices"]')!;

    expect(betaInvoices.querySelector('button[aria-label^="Download invoice"]')).toBeNull();
    await click(alphaInvoices, "PDF");
    await settle();

    expect(manager.getInvoicePdf).toHaveBeenCalledWith("alpha", "alpha-inv", expect.any(AbortSignal));
    expect(savedAs).toBe("INV-1.pdf");
    expect(createObjectURL).toHaveBeenCalledWith(pdf);
});

it("INV3: the orphan card lists unregistered vendor VPSs and CP hosts missing from the vendor, and checks none for a failed provider", async () => {
    const manager = fakeManager();
    manager.listVps.mockImplementation(async (providerId: string) => {
        if (providerId === "beta") throw new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
        return inventory(providerId, "alpha-2");
    });
    const hosts: ControlPlaneHostReads = { listHosts: async () => [
        { providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 1 },
        { providerId: "beta", vendorId: "beta-1", occupiedSlots: 1 },
    ] };
    await render(manager, "inventory", { hosts });

    expect(card("Not registered in the control plane").textContent).toContain("alpha-2");
    expect(card("Missing from the vendor").textContent).toContain("alpha-1");
    expect(card("Missing from the vendor").textContent).not.toContain("beta-1");
    expect(card("Orphans").textContent).toContain("Beta: inventory read failed; 1 control plane host(s) not checked");
});

it("UI7: the Audit tab names each admin as the website resolves them and refilters by user and action type", async () => {
    const manager = fakeManager();
    const adminId = "00000000-0000-4000-8000-0000000000a1";
    manager.listAuditEvents.mockResolvedValue({ nextCursor: null, items: [
        { id: "00000000-0000-4000-8000-000000000001", user: adminId, actionType: "invoice.pay", timestamp: AS_OF },
        { id: "00000000-0000-4000-8000-000000000002", user: "control-plane", actionType: "vps.cancel_at_term_end", timestamp: AS_OF },
    ] });
    await render(manager, "audit", { admins: [{ id: adminId, name: "Ada Admin" }] });

    expect(activeTabs()).toEqual(["Audit"]);
    expect(card("Audit log").textContent).toContain("Ada Admin");
    expect(card("Audit log").textContent).toContain("Pay invoice");
    expect(card("Audit log").textContent).toContain("Control plane");

    await select(card("Audit log"), "User", adminId);
    await select(card("Audit log"), "Action", "invoice.pay");

    expect(manager.listAuditEvents).toHaveBeenLastCalledWith({ user: adminId, actionType: "invoice.pay" }, expect.any(AbortSignal));
});

it("UI7: Load more appends the next audit page, and a filter change starts again from the first page", async () => {
    const manager = fakeManager();
    const event = (id: string) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, user: "control-plane", actionType: "vps.reboot" as const, timestamp: AS_OF });
    manager.listAuditEvents.mockImplementation(async (query: { cursor?: string }) => (query.cursor === "page-2"
        ? { items: [event("2")], nextCursor: null }
        : { items: [event("1")], nextCursor: "page-2" }));
    await render(manager, "audit");

    await click(card("Audit log"), "Load more");
    await settle();
    expect(card("Audit log").querySelectorAll("tbody tr")).toHaveLength(2);
    expect(card("Audit log").textContent).not.toContain("Load more");

    await select(card("Audit log"), "Action", "vps.reboot");

    expect(manager.listAuditEvents).toHaveBeenLastCalledWith({ actionType: "vps.reboot" }, expect.any(AbortSignal));
    expect(card("Audit log").querySelectorAll("tbody tr")).toHaveLength(1);
});

/** Picks an option in the labelled select inside a card and lets the reads settle. */
async function select(scope: HTMLElement, label: string, value: string) {
    const field = [...scope.querySelectorAll("label")].find((candidate) => candidate.textContent?.startsWith(label))?.querySelector("select");
    if (!field) throw new Error(`No ${label} select`);
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
}
