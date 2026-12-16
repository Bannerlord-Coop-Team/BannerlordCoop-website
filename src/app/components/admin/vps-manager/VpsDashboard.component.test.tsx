import { act } from "react";
import { expect, it, vi } from "vitest";
import type { AdminName } from "@/app/lib/supabase/users";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import { spend, USD } from "@/app/lib/vps-manager/test-fixtures";
import type { ActionType, Capability, ControlPlaneHostReads, VpsList } from "@/app/lib/vps-manager/types";
import { AS_OF, button, click, controlPlaneWith, enter, fakeManager, inventory, mountDashboardRoot, provider, runningVps, settle, type FakeManager } from "./test-harness";

const controlPlane = controlPlaneWith([{ providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 1 }]);
const dashboard = mountDashboardRoot();
const card = (name: string) => dashboard.region(name);
const mounted = (name: string) => dashboard.mounted(name);

/** Renders the dashboard's `view` tab around the given manager, audit admins and CP hosts (by default alpha-1 registered). */
async function render(manager: FakeManager, view?: string, { admins = null, hosts = controlPlane }: { admins?: AdminName[] | null; hosts?: ControlPlaneHostReads } = {}) {
    await dashboard.render({ reads: manager, controlPlane: hosts }, view, admins);
}

/** A one-VPS inventory whose VPS has this name. */
function oneVps(providerId: string, name: string): VpsList {
    return inventory(providerId, [runningVps(providerId, name)]);
}

/** The labels of the tabs marked as the current page. */
function activeTabs(): string[] {
    return [...dashboard.container.querySelectorAll('nav[aria-label="VPS Manager"] a[aria-current="page"]')].map((link) => link.textContent?.trim() ?? "");
}

it("UI3: a failed inventory card shows its own error and retry while other cards keep their data", async () => {
    const manager = fakeManager();
    let betaFails = true;
    manager.listVps.mockImplementation(async (providerId: string) => {
        if (providerId === "beta" && betaFails) throw new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
        return oneVps(providerId, `${providerId}-1`);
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
    await act(async () => finish(oneVps("alpha", "alpha-2")));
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
    { view: "costs", tab: "Costs", section: "Costs", reads: [0, 2, 2] },
    { view: "inventory", tab: "Inventory", section: "Inventory", reads: [0, 0, 2] },
    { view: "orders", tab: "Orders", section: "Orders", reads: [0, 0, 0] },
    { view: "audit", tab: "Audit", section: "Audit log", reads: [0, 0, 0] },
])("UI2: ?view=$view selects the $tab tab and mounts only its cards, so other tabs make no vendor reads", async ({ view, tab, section, reads }) => {
    const manager = fakeManager();
    await render(manager, view);

    expect(activeTabs()).toEqual([tab]);
    expect(["Provider status", "Costs", "Inventory", "Orders", "Audit log"].filter(mounted)).toEqual([section]);
    expect([manager.getProviderHealth, manager.getExpenses, manager.listVps].map((read) => new Set(read.mock.calls.map(([id]) => id)).size)).toEqual(reads);
});

/** Serves Alpha with the given capabilities and Beta without extras. */
function withAlphaCapabilities(manager: FakeManager, capabilities: Capability[]) {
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
    const saveFile = vi.fn();
    await dashboard.render({ reads: manager, controlPlane, saveFile }, "costs");
    const alphaInvoices = dashboard.regionStartingWith("Alpha invoices");
    const betaInvoices = dashboard.regionStartingWith("Beta invoices");

    expect(betaInvoices.querySelector('button[aria-label^="Download invoice"]')).toBeNull();
    await click(alphaInvoices, "PDF");

    expect(manager.getInvoicePdf).toHaveBeenCalledWith("alpha", "alpha-inv");
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(pdf, "INV-1.pdf");
});

it("EXP6: Export CSV stays disabled while a provider's spend read has failed, and once it is read exports every provider's spend", async () => {
    const manager = fakeManager();
    const read = manager.getExpenses.getMockImplementation()!;
    let betaFails = true;
    manager.getExpenses.mockImplementation(async (providerId: string, range: { from: string; to: string }) => {
        if (providerId === "beta" && betaFails) throw new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
        return { ...await read(providerId, range), actual: [spend("2026-11", "us-west", 7 * USD)] };
    });
    const saveFile = vi.fn();
    await dashboard.render({ reads: manager, controlPlane, saveFile }, "costs");
    const spendCard = dashboard.regionStartingWith("Actual spend");
    expect(button(spendCard, "Export CSV").disabled).toBe(true);

    betaFails = false;
    await click(spendCard, "Retry");
    await click(spendCard, "Export CSV");

    const [[csv, filename]] = saveFile.mock.calls;
    expect(filename).toMatch(/^vps-spend-\d{4}-\d{2}-to-\d{4}-\d{2}\.csv$/u);
    const reader = new FileReader(); // jsdom's Blob has no text()
    await new Promise((resolve) => { reader.onload = resolve; reader.readAsText(csv); });
    expect(reader.result).toContain("2026-11,Beta,us-west,7.00,vendor");
});

it("INV3: the orphan card lists unregistered vendor VPSs and CP hosts missing from the vendor, and checks none for a failed provider", async () => {
    const manager = fakeManager();
    manager.listVps.mockImplementation(async (providerId: string) => {
        if (providerId === "beta") throw new VpsManagerError("vendor_unavailable", "Vendor unavailable (vendor_unavailable)");
        return oneVps(providerId, "alpha-2");
    });
    const hosts = controlPlaneWith([
        { providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 1 },
        { providerId: "beta", vendorId: "beta-1", occupiedSlots: 1 },
    ]);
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

    await enter(card("Audit log"), "User", adminId);
    await settle();
    await enter(card("Audit log"), "Action", "invoice.pay");
    await settle();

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
    expect(card("Audit log").querySelectorAll("tbody tr")).toHaveLength(2);
    expect(card("Audit log").textContent).not.toContain("Load more");

    await enter(card("Audit log"), "Action", "vps.reboot");
    await settle();

    expect(manager.listAuditEvents).toHaveBeenLastCalledWith({ actionType: "vps.reboot" }, expect.any(AbortSignal));
    expect(card("Audit log").querySelectorAll("tbody tr")).toHaveLength(1);
});

it("UI7: Refresh starts again from the first page, so events that newer ones push off it still show", async () => {
    const manager = fakeManager();
    // One event per page, newest first; a page's cursor is its event's action type.
    let log: ActionType[] = ["vps.rescue", "vps.reinstall"];
    manager.listAuditEvents.mockImplementation(async ({ cursor }: { cursor?: string }) => {
        const index = cursor === undefined ? 0 : log.indexOf(cursor as ActionType) + 1;
        const actionType = log[index];
        return { items: [{ id: actionType, user: "control-plane", actionType, timestamp: AS_OF }], nextCursor: index + 1 < log.length ? actionType : null };
    });
    await render(manager, "audit");
    await click(card("Audit log"), "Load more");
    log = ["vps.reboot", ...log];

    await click(card("Audit log"), "Refresh");
    await click(card("Audit log"), "Load more");

    expect([...card("Audit log").querySelectorAll("tbody tr")].map((row) => row.lastChild?.textContent)).toEqual(["Reboot", "Rescue"]);
});
