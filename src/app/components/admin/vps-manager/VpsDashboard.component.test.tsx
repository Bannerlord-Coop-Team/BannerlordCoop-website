import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ControlPlaneHostReads, ProviderStatus, VpsList, VpsManagerReads } from "@/app/lib/vps-manager/types";
import { VpsManagerError } from "@/app/lib/vps-manager/http-reads";
import { VpsDashboard } from "./VpsDashboard";
import { createVpsQueryClient } from "./VpsManagerPage";
import { VpsReadsContext } from "./use-reads";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const AS_OF = "2026-12-01T10:00:00.000Z";

/** An enabled provider without invoices, so only inventory and expense cards read it. */
function provider(id: string, displayName: string): ProviderStatus {
    return {
        id, displayName, enabled: true, capabilities: ["billing"], imageIds: [],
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
function fakeManager(): VpsManagerReads & { listVps: Spy; getExpenses: Spy; getProviderHealth: Spy } {
    return {
        listProviders: async () => ({ asOf: AS_OF, readOnly: false, items: [provider("alpha", "Alpha"), provider("beta", "Beta")] }),
        getProviderHealth: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, health: provider(providerId, providerId).health, credentialExpiresAt: null })),
        listVps: vi.fn(async (providerId: string) => inventory(providerId, `${providerId}-1`)),
        getExpenses: vi.fn(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, runRate: [], actual: [] })),
        listInvoices: async (providerId, range) => ({ providerId, asOf: AS_OF, ...range, items: [] }),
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
});

/** Renders the dashboard's `view` tab around the given manager and waits for the first reads to settle. */
async function render(manager: VpsManagerReads, view?: string) {
    await act(async () => root.render(
        <QueryClientProvider client={createVpsQueryClient()}>
            <VpsReadsContext value={{ manager, controlPlane }}><VpsDashboard view={view} /></VpsReadsContext>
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
