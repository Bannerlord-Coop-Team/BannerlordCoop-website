import { act } from "react";
import { expect, it } from "vitest";
import { VpsManagerError } from "@/app/lib/vps-manager/http-client";
import type { VpsList } from "@/app/lib/vps-manager/types";
import { click, controlPlaneWith, fakeManager, inventory, runningVps, mountDashboardRoot, settle, type FakeManager } from "./test-harness";

const controlPlane = controlPlaneWith([{ providerId: "alpha", vendorId: "alpha-1", occupiedSlots: 1 }]);
const dashboard = mountDashboardRoot();
const card = (name: string) => dashboard.region(name);
const mounted = (name: string) => dashboard.mounted(name);

/** Renders the dashboard's `view` tab around the given manager and the CP with alpha-1 registered. */
async function render(manager: FakeManager, view?: string) {
    await dashboard.render({ manager, controlPlane }, view);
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
    { view: "costs", tab: "Costs", reads: [0, 2, 2] },
    { view: "inventory", tab: "Inventory", reads: [0, 0, 2] },
])("?view=$view selects the $tab tab and mounts only its cards, so other tabs make no vendor reads", async ({ view, tab, reads }) => {
    const manager = fakeManager();
    await render(manager, view);

    expect(activeTabs()).toEqual([tab]);
    expect(["Provider status", "Costs", "Inventory"].filter(mounted)).toEqual([tab]);
    expect([manager.getProviderHealth, manager.getExpenses, manager.listVps].map((read) => new Set(read.mock.calls.map(([id]) => id)).size)).toEqual(reads);
});
