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

/** A fake manager whose every read succeeds; tests override `listVps`. */
function fakeManager(): VpsManagerReads & { listVps: ReturnType<typeof vi.fn> } {
    return {
        listProviders: async () => ({ asOf: AS_OF, readOnly: false, items: [provider("alpha", "Alpha"), provider("beta", "Beta")] }),
        getProviderHealth: async (providerId) => ({ providerId, asOf: AS_OF, health: provider(providerId, providerId).health, credentialExpiresAt: null }),
        listVps: vi.fn(async (providerId: string) => inventory(providerId, `${providerId}-1`)),
        getExpenses: async (providerId, range) => ({ providerId, asOf: AS_OF, ...range, runRate: [], actual: [] }),
        listInvoices: async (providerId, range) => ({ providerId, asOf: AS_OF, ...range, items: [] }),
        getBudget: async () => ({ monthly: { amountMicrocents: 0, currency: "USD" } }),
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

/** Renders the dashboard around the given manager and waits for the first reads to settle. */
async function render(manager: VpsManagerReads) {
    await act(async () => root.render(
        <QueryClientProvider client={createVpsQueryClient()}>
            <VpsReadsContext value={{ manager, controlPlane }}><VpsDashboard /></VpsReadsContext>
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
    await render(manager);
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
    await render(manager);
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
