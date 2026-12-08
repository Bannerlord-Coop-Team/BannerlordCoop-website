import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";
import type { AdminName } from "@/app/lib/vps-manager/audit";
import { listedVps } from "@/app/lib/vps-manager/test-fixtures";
import type { Capability, ControlPlaneHostReads, ProviderStatus, Vps, VpsList, VpsManagerReads, VpsManagerWrites } from "@/app/lib/vps-manager/types";
import { VpsDashboard } from "./VpsDashboard";
import { createVpsQueryClient } from "./VpsManagerPage";
import { VpsPortsContext, type VpsPorts } from "./use-reads";

// Shared doubles and DOM helpers for the VPS Manager component tests; every row is synthetic.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

export const AS_OF = "2026-12-01T10:00:00.000Z";
type Spy = ReturnType<typeof vi.fn>;
export type FakeManager = VpsManagerReads & { [K in keyof VpsManagerReads]: Spy };
export type FakeWrites = VpsManagerWrites & { [K in keyof VpsManagerWrites]: Spy };

/** An enabled provider declaring the given capabilities. */
export function provider(id: string, displayName: string, capabilities: Capability[] = ["billing"], imageIds: string[] = []): ProviderStatus {
    return {
        id, displayName, enabled: true, capabilities, imageIds,
        health: { state: "ok", lastSuccessAt: null, lastFailureAt: null, lastFailureCode: null, lastAuthFailureAt: null, failureCount: 0 },
    };
}

/** A running VPS named after its id. */
export function runningVps(providerId: string, id: string, overrides: Partial<Vps> = {}): Vps {
    return { ...listedVps(providerId, id, null), ...overrides };
}

/** An inventory of the given VPSs. */
export function inventory(providerId: string, items: Vps[]): VpsList {
    return { providerId, asOf: AS_OF, complete: true, listedCount: items.length, items };
}

/** A fake manager over the given providers whose reads succeed with one VPS each and nothing else listed. */
export function fakeManager(providers: ProviderStatus[] = [provider("alpha", "Alpha"), provider("beta", "Beta")]): FakeManager {
    return {
        listProviders: vi.fn(async () => ({ asOf: AS_OF, readOnly: false, items: providers })),
        getProviderHealth: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, health: provider(providerId, providerId).health, credentialExpiresAt: null })),
        listVps: vi.fn(async (providerId: string) => inventory(providerId, [runningVps(providerId, `${providerId}-1`)])),
        getExpenses: vi.fn(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, runRate: [], actual: [] })),
        listInvoices: vi.fn(async (providerId: string, range: { from: string; to: string }) => ({ providerId, asOf: AS_OF, ...range, items: [] })),
        getVpsHostKeys: vi.fn(async () => { throw new Error("unexpected getVpsHostKeys"); }),
        listPlans: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, items: [] })),
        listOrders: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, items: [] })),
        getInvoicePdf: vi.fn(async () => ({ blob: new Blob(["%PDF"]), filename: "INV-1.pdf" })),
        getBalance: vi.fn(async (providerId: string) => ({ providerId, asOf: AS_OF, credit: { amountMicrocents: 25 * 100_000_000, currency: "USD" as const } })),
        listAuditEvents: vi.fn(async () => ({ items: [], nextCursor: null })),
    };
}

/** Fake writes that fail until a test says what each returns, so an unexpected write is visible. */
export function fakeWrites(): FakeWrites {
    const unexpected = () => vi.fn(async () => { throw new Error("unexpected write"); });
    return {
        createOrder: unexpected(), cancelAtTermEnd: unexpected(), undoCancel: unexpected(), reboot: unexpected(),
        rescue: unexpected(), reinstall: unexpected(), payInvoice: unexpected(),
    };
}

/** A CP host list reader with the given hosts. */
export function controlPlaneWith(hosts: Awaited<ReturnType<ControlPlaneHostReads["listHosts"]>> = []): ControlPlaneHostReads {
    return { listHosts: async () => hosts };
}

/** Mounts a fresh React root per test and returns helpers that act on it. */
export function mountDashboardRoot() {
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

    return {
        /** Renders the dashboard's `view` tab around the given ports and audit admins, and waits for the first reads to settle. */
        async render(dependencies: Partial<VpsPorts> & Pick<VpsPorts, "manager">, view?: string, admins: readonly AdminName[] | null = null) {
            const ports = { writes: fakeWrites(), controlPlane: controlPlaneWith(), ...dependencies };
            await act(async () => root.render(
                <QueryClientProvider client={createVpsQueryClient()}>
                    <VpsPortsContext value={ports}><VpsDashboard view={view} admins={admins} /></VpsPortsContext>
                </QueryClientProvider>,
            ));
            await settle();
        },
        /** The card or form with this accessible name. */
        region(name: string): HTMLElement {
            const element = container.querySelector<HTMLElement>(`[aria-label="${name}"]`);
            if (element === null) throw new Error(`Nothing named ${name}`);
            return element;
        },
        /** Whether an element with this accessible name is mounted. */
        mounted(name: string): boolean {
            return container.querySelector(`[aria-label="${name}"]`) !== null;
        },
        get container() {
            return container;
        },
    };
}

/** Lets pending reads resolve and React commit their results. */
export async function settle() {
    for (let round = 0; round < 5; round++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** The first button in an element whose text matches. */
export function button(scope: HTMLElement, text: string): HTMLButtonElement {
    const found = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text));
    if (!found) throw new Error(`No ${text} button`);
    return found;
}

/** Clicks the first button in an element whose text matches and lets the result settle. */
export async function click(scope: HTMLElement, text: string) {
    const target = button(scope, text);
    await act(async () => target.click());
    await settle();
}

/** Sets a labelled input, textarea or select the way a user would, through React's change handling. */
export async function enter(scope: HTMLElement, label: string, value: string) {
    const control = [...scope.querySelectorAll("label")].find((candidate) => candidate.textContent?.startsWith(label))?.querySelector("input, textarea, select");
    if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement)) throw new Error(`No ${label} field`);
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")?.set;
    await act(async () => {
        setter?.call(control, value);
        control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
}
