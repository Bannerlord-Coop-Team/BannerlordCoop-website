import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostingAdminHostResources, HostingAdminRegionRequest, HostingAdminVpsHost, HostingAdminVpsInventory, HostingRegionCatalogRead } from "@/app/lib/control-plane/types";
import { VpsView } from "./VpsView";

const mocks = vi.hoisted(() => ({ request: vi.fn(), resources: vi.fn(), billing: vi.fn(), oracle: vi.fn(), regionRequests: vi.fn(), session: vi.fn() }));
vi.mock("@/app/lib/control-plane/client", async importOriginal => ({
    ...await importOriginal<typeof import("@/app/lib/control-plane/client")>(),
    requestControlPlaneAdmin: mocks.request,
}));
vi.mock("@/app/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ auth: { getSession: mocks.session } }) }));
vi.mock("./RunnerOnboardingStatus", () => ({ RunnerOnboardingStatus: () => <span>Runner current</span> }));
vi.mock("./VpsSlotCapacityRaise", () => ({ VpsSlotCapacityRaise: () => <span>Raise slots</span> }));
vi.mock("./VpsSlotDecommission", () => ({ VpsSlotDecommission: () => <span>Decommission slots</span> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
const NO_REGIONS: HostingRegionCatalogRead = { regions: [], error: null };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    mocks.request.mockImplementation(options => options.operation === "control-plane-host-resources" ? mocks.oracle(options) : options.operation === "region-requests"
        ? mocks.regionRequests(options)
        : (options.input.includeLiveData ? mocks.resources : mocks.billing)(options));
    mocks.billing.mockResolvedValue({ ...inventory(true), liveDataIncluded: false });
    mocks.regionRequests.mockResolvedValue({ items: [], nextCursor: null });
    mocks.oracle.mockResolvedValue(resources(60, 40));
    mocks.session.mockResolvedValue({ data: { session: { access_token: "test-token" } } });
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });
function inventory(liveDataIncluded = false, name = "host-a"): HostingAdminVpsInventory {
    const item = host(name, resources(60, 40), 0);
    return { liveDataIncluded, nextCursor: null, hosts: [{ ...item, resources: liveDataIncluded ? item.resources : null,
        occupiedSlots: item.occupiedSlots.map(slot => ({ ...slot, resources: liveDataIncluded ? slot.resources : null })),
        cost: liveDataIncluded ? item.cost : null, providerCheckedAt: liveDataIncluded ? item.providerCheckedAt : null }],
        controlPlaneHost: liveDataIncluded ? resources(60, 40) : null,
        availableHosts: [], runnerTargetSourceCommit: liveDataIncluded ? "target-source" : null };
}

function oracleCard() {
    return [...container.querySelectorAll('h3')].find(heading => heading.textContent === 'Oracle control plane')!.closest('section')!.textContent;
}

it.each(["unknown", "rejected"] as const)("confirms a repeat after %s delivery and fences duplicate clicks", async (state) => {
    const request: HostingAdminRegionRequest = {
        requestId: "11111111-1111-4111-8111-111111111111", discordUserId: "website-account",
        region: "france", createdAt: "2026-12-01T11:00:00.000Z",
        allocatedRegions: [], notifiedAt: null, canNotify: true,
        ...(state === "unknown" ? { deliveryUnknownId: "22222222-2222-4222-8222-222222222222" }
            : { deliveryRejectedId: "22222222-2222-4222-8222-222222222222" }),
    };
    mocks.regionRequests.mockResolvedValue({ items: [request, { ...request, requestId: "other", deliveryUnknownId: null, deliveryRejectedId: null }], nextCursor: null });
    let resolve!: (result: { requestId: string; notifiedAt: string; sent: boolean }) => void;
    const response = new Promise(accept => { resolve = accept; });
    const defaultRequest = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(input => input.operation === "notify-region-request" ? response : defaultRequest(input));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const sends = () => mocks.request.mock.calls.filter(([input]) => input.operation === "notify-region-request");
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    const button = [...container.querySelectorAll("button")].find(button => button.textContent === "Re-notify")!;
    expect(container.textContent).toContain("Notify");
    const status = state === "unknown" ? "Delivery unknown" : "Delivery failed";
    expect(container.textContent).toContain(status);
    await act(async () => button.click());
    expect(sends()).toHaveLength(0);
    await act(async () => { button.click(); button.click(); });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(button.disabled).toBe(true);
    expect(sends()).toHaveLength(1);
    expect(sends()[0][0]).toMatchObject({ accessToken: "test-token", input: {
        requestId: request.requestId, expectedNotifiedAt: request.notifiedAt, expectedReviewId: request.deliveryUnknownId ?? request.deliveryRejectedId,
    } });
    const stamp = "2026-12-02T12:00:00.000Z";
    await act(async () => resolve({ requestId: request.requestId, notifiedAt: stamp, sent: true }));
    expect(container.querySelector(`time[datetime="${stamp}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain(status);
    expect(button.disabled).toBe(false);
});

it("loads and refreshes Oracle while fleet resources and billing remain stalled", async () => {
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockReturnValue(new Promise(() => {}));
    const initial = resources(60, 40);
    const updated = { ...initial, cpuPercent: 12.3 };
    mocks.oracle.mockResolvedValueOnce(initial).mockResolvedValueOnce(updated);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(oracleCard()).toContain("47.7%");
    expect(oracleCard()).not.toContain("Loading");
    expect(container.textContent).toContain("Loading live resource");
    expect(mocks.oracle).toHaveBeenCalledWith(expect.objectContaining({ operation: "control-plane-host-resources" }));
    expect(mocks.oracle.mock.calls[0][0]).not.toHaveProperty("input");
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(oracleCard()).toContain("12.3%");
    expect(mocks.resources).toHaveBeenCalledTimes(1);
    expect(mocks.billing).toHaveBeenCalledTimes(1);
});

it("keeps Oracle readings independent when a later fleet response arrives", async () => {
    const fleet = deferred();
    mocks.resources.mockReturnValue(fleet.promise);
    mocks.oracle.mockResolvedValue({ ...resources(60, 40), cpuPercent: 12.3 });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => fleet.resolve(inventory(true)));
    expect(oracleCard()).toContain("12.3%");
    expect(oracleCard()).not.toContain("47.7%");
});

it("retains and labels failed Oracle readings, retries only Oracle, and clears a missing observation", async () => {
    mocks.resources.mockResolvedValue(inventory(true));
    mocks.oracle.mockResolvedValueOnce(resources(60, 40)).mockRejectedValueOnce(new Error("Oracle unavailable"))
        .mockResolvedValueOnce(null);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(oracleCard()).toContain("47.7%");
    expect(container.textContent).toContain("Showing the last Oracle readings");
    const fleetCalls = mocks.resources.mock.calls.length;
    await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === "Retry Oracle readings")!.click());
    expect(mocks.resources).toHaveBeenCalledTimes(fleetCalls);
    expect(oracleCard()).toContain("No current trusted resource observation");
    expect(container.textContent).not.toContain("Showing the last Oracle readings");
});

it("bounds slow Oracle reads, pauses hidden tabs and aborts on unmount", async () => {
    mocks.resources.mockResolvedValue(inventory(true));
    mocks.oracle.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.oracle).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Oracle readings timed out");
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await act(async () => vi.advanceTimersByTimeAsync(30_000));
        expect(mocks.oracle).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("visible");
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect(mocks.oracle).toHaveBeenCalledTimes(2);
        const signal = mocks.oracle.mock.calls[1][0].signal as AbortSignal;
        await act(async () => root.render(null));
        expect(signal.aborted).toBe(true);
    } finally { visibility.mockRestore(); }
});
function deferred() {
    let resolve!: (value: HostingAdminVpsInventory) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<HostingAdminVpsInventory>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
it("shows fleet slot totals above the Oracle control plane card", async () => {
    const listed = inventory(true);
    listed.hosts[0] = { ...listed.hosts[0], region: "us-east" };
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={listed} />));
    const text = container.textContent ?? "";
    const totals = text.indexOf("Total slots");
    const oracle = text.indexOf("Oracle control plane");
    expect(totals).toBeGreaterThan(-1);
    expect(oracle).toBeGreaterThan(totals);
    expect(text).toContain("Taken slots");
    expect(text).toContain("US-East");
    expect(text).toContain("1 taken / 3 total");
});

it("shows usable inventory before readings and preserves an expanded row when they arrive", async () => {
    const read = deferred(); mocks.resources.mockReturnValue(read.promise);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.textContent).toContain("host-a");
    expect(container.textContent).toContain("testserver");
    expect(container.textContent).toContain("Runner current");
    expect(container.textContent).toContain("Loading live resource");
    expect(container.textContent).not.toContain("unavailable");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand details for host-a"]')!.click());
    expect(container.textContent).toContain("Slot 1 · UDP 4200");
    await act(async () => read.resolve(inventory(true)));
    expect(container.textContent).not.toContain("Loading");
    expect(container.textContent).toContain("47.7%");
    expect(container.querySelector('button[aria-label="Collapse details for host-a"]')).not.toBeNull();
    expect(mocks.resources).toHaveBeenCalledWith(expect.objectContaining({ accessToken: "test-token", operation: "vps-hosts" }));
});

it("follows the telemetry cursor and publishes the completed scan", async () => {
    mocks.resources.mockResolvedValueOnce({ ...inventory(true), nextCursor: "live-continuation" })
        .mockResolvedValueOnce(inventory(true, "host-b"));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(mocks.resources.mock.calls).toEqual([null, "live-continuation"].map(storedAfter => [{
        accessToken: "test-token", operation: "vps-hosts", signal: expect.any(AbortSignal),
        input: { includeLiveData: true, includeProviderInventory: false, storedAfter },
    }]));
    expect(container.textContent).toContain("host-a");
    expect(container.textContent).toContain("host-b");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand details for host-a"]')!.click());
    expect(container.textContent).not.toContain("Loading live resource");
});

it("keeps inventory on failure and retries live readings", async () => {
    mocks.resources.mockRejectedValueOnce(new Error("Provider unavailable")).mockResolvedValueOnce(inventory(true));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.textContent).toContain("host-a");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Provider unavailable");
    await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === "Retry live readings")!.click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("47.7%");
    expect(mocks.resources).toHaveBeenCalledTimes(2);
});
it("ignores an old result after the server supplies a new inventory", async () => {
    const old = deferred(); const current = deferred();
    mocks.resources.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(false, "host-b")} />));
    await act(async () => old.resolve(inventory(true)));
    expect(container.textContent).toContain("host-b");
    expect(container.textContent).not.toContain("host-a");
    await act(async () => current.resolve(inventory(true, "host-b")));
    expect(container.textContent).not.toContain("Loading live resource");
});
it.each([true, undefined])("does not reload an already complete or legacy response (%s)", async (flag) => {
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={{ ...inventory(true), liveDataIncluded: flag }} />));
    expect(mocks.resources).not.toHaveBeenCalled();
});

it.each([null, "confirmed-requester@example.test"])("shows Discord details and optional website email (%s), then removes the dismissed row", async requesterWebsiteEmail => {
    const accountId = "33333333-3333-4333-8333-333333333333";
    const discordId = "123456789012345678";
    const displayName = "<b>Requester</b>";
    mocks.regionRequests.mockResolvedValue({ items: [{
        requestId: "11111111-1111-4111-8111-111111111111",
        discordUserId: accountId,
        requesterDiscord: { id: discordId, username: "discord_requester", displayName },
        requesterWebsiteEmail,
        region: "united-kingdom",
        createdAt: "2026-10-08T12:00:00.000Z",
        canNotify: true,
        allocatedRegions: ["germany"],
        notifiedAt: null,
    }], nextCursor: null });
    mocks.request.mockImplementation(async options => {
        if (options.operation === "region-requests") return mocks.regionRequests(options);
        if (options.operation === "control-plane-host-resources") return mocks.oracle(options);
        if (options.operation === "resolve-region-request") return {};
        return options.input.includeLiveData ? mocks.resources(options) : mocks.billing(options);
    });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(true)} />));
    expect(container.textContent).toContain("Pending region requests");
    expect(container.textContent).toContain("United Kingdom");
    expect(container.textContent).toContain("Germany");
    const requester = container.querySelector('[aria-labelledby="pending-region-requests-heading"] tbody tr')?.children[1];
    const expected = ["@discord_requester", displayName, discordId];
    if (requesterWebsiteEmail) expected.push(requesterWebsiteEmail);
    expect([...requester!.children].map(element => element.textContent)).toEqual(expected);
    expect(requester?.querySelector("b")).toBeNull();
    expect(container.textContent).not.toContain(accountId);
    expect(container.textContent).toContain("Dismiss");
    expect(container.textContent).not.toContain("Approve");
    expect(container.textContent).not.toContain("Fulfill");
    expect(container.textContent).not.toContain("Requests are saved without");
    const dismiss = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Dismiss");
    expect(dismiss).toBeDefined();
    await act(async () => dismiss!.click());
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
        operation: "resolve-region-request",
        input: { requestId: "11111111-1111-4111-8111-111111111111", resolution: "dismissed" },
    }));
    expect(container.textContent).not.toContain("united-kingdom");
});

it("notifies a requester once and keeps the request pending with a notified badge", async () => {
    mocks.regionRequests.mockResolvedValue({ items: [{
        requestId: "11111111-1111-4111-8111-111111111111",
        discordUserId: "33333333-3333-4333-8333-333333333333",
        region: "united-kingdom",
        createdAt: "2026-10-08T12:00:00.000Z",
        canNotify: true,
        allocatedRegions: [],
        notifiedAt: null,
    }], nextCursor: null });
    mocks.request.mockImplementation(async options => {
        if (options.operation === "region-requests") return mocks.regionRequests(options);
        if (options.operation === "control-plane-host-resources") return mocks.oracle(options);
        if (options.operation === "notify-region-request") {
            return { requestId: options.input.requestId, notifiedAt: "2026-10-10T12:00:00.000Z", sent: true };
        }
        return options.input.includeLiveData ? mocks.resources(options) : mocks.billing(options);
    });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(true)} />));
    expect(container.textContent).not.toContain("Notified");
    const notify = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Notify");
    expect(notify).toBeDefined();
    await act(async () => notify!.click());
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
        operation: "notify-region-request",
        input: { requestId: "11111111-1111-4111-8111-111111111111", expectedNotifiedAt: null, expectedReviewId: null },
    }));
    expect(container.textContent).toContain("Notified");
    expect(container.textContent).toContain("United Kingdom");
    const buttons = [...container.querySelectorAll<HTMLButtonElement>("button")].map(button => button.textContent);
    expect(buttons).not.toContain("Notify");
    expect(buttons).toContain("Re-notify");
    expect(buttons).toContain("Dismiss");
});

it.each([null, "requester@example.test"])("falls back to the website email or requester ID (%s)", async requesterWebsiteEmail => {
    const accountId = "33333333-3333-4333-8333-333333333333";
    mocks.regionRequests.mockResolvedValue({ items: [{
        requestId: "22222222-2222-4222-8222-222222222222",
        discordUserId: accountId,
        requesterWebsiteEmail,
        region: "germany",
        createdAt: "2026-10-08T12:00:00.000Z",
        canNotify: false,
        allocatedRegions: [],
        notifiedAt: null,
    }], nextCursor: null });
    mocks.request.mockImplementation(async options => options.operation === "region-requests"
        ? mocks.regionRequests(options)
        : options.input.includeLiveData ? mocks.resources(options) : mocks.billing(options));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(true)} />));
    expect(container.textContent).toContain("Dismiss");
    expect(container.querySelector('[aria-labelledby="pending-region-requests-heading"] tbody tr')?.children[1].firstChild?.textContent)
        .toBe(requesterWebsiteEmail ?? accountId);
    expect(container.textContent).toContain("No confirmed email");
    expect(container.textContent).not.toContain("Notify");
});

it("updates readings in place without overlapping slow requests or collapsing details", async () => {
    const next = deferred();
    mocks.resources.mockResolvedValueOnce(inventory(true)).mockReturnValueOnce(next.promise);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand details for host-a"]')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("47.7%");
    expect(container.textContent).not.toContain("Loading");
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    const updated = inventory(true);
    updated.hosts[0].resources!.cpuPercent = 12.3;
    await act(async () => next.resolve(updated));
    expect(container.textContent).toContain("12.3%");
    expect(container.querySelector('button[aria-label="Collapse details for host-a"]')).not.toBeNull();
});

it("labels retained readings on failure and recovers automatically", async () => {
    mocks.resources.mockResolvedValueOnce(inventory(true))
        .mockRejectedValueOnce(new Error("Provider unavailable"))
        .mockResolvedValueOnce({ ...inventory(true), controlPlaneHost: null });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(container.textContent).toContain("47.7%");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Showing the last resource readings");
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(oracleCard()).toContain("47.7%");
});

it("pauses hidden tabs, resumes on return, and cancels requests on unmount", async () => {
    mocks.resources.mockResolvedValue(inventory(true));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(mocks.resources).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    const next = deferred();
    mocks.resources.mockReturnValueOnce(next.promise);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    const signal = mocks.resources.mock.calls[1][0].signal as AbortSignal;
    await act(async () => root.render(null));
    expect(signal.aborted).toBe(true);
    await act(async () => next.resolve(inventory(true)));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
});

it("refreshes an initially complete snapshot after the interval", async () => {
    const updated = inventory(true);
    updated.hosts[0].resources!.cpuPercent = 12.3;
    mocks.resources.mockResolvedValue(updated);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(true)} />));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(mocks.resources).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("12.3%");
});

it("shows resources and runner state while billing is pending, then merges only provider fields", async () => {
    const billing = deferred();
    mocks.billing.mockReturnValue(billing.promise);
    const live = inventory(true);
    live.hosts[0].occupiedSlots.push(...host("host-a", resources(60, 40), 1).occupiedSlots);
    live.hosts[0].availableServers = 1;
    live.hosts[0].runningServers = 2;
    mocks.resources.mockResolvedValue(live);
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.textContent).toContain("47.7%");
    expect(container.textContent).toContain("Runner current");
    expect(container.textContent).toContain("Loading billing readings");
    expect(container.querySelector('[data-label="Billing"]')?.textContent).toContain("Loading");
    expect(container.querySelector('[data-label="Capacity"]')?.textContent).toContain("Taken2");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand details for host-a"]')!.click());
    await act(async () => billing.resolve({ ...inventory(), hosts: inventory(true).hosts }));
    expect(container.querySelector('[data-label="Billing"]')?.textContent).toContain("$12.32 / month");
    expect(container.querySelector('[data-label="Capacity"]')?.textContent).toContain("Taken2");
    expect(container.textContent).toContain("47.7%");
    expect(container.querySelector('button[aria-label="Collapse details for host-a"]')).not.toBeNull();
    expect(mocks.resources).toHaveBeenCalledWith(expect.objectContaining({ input: { includeLiveData: true, includeProviderInventory: false, storedAfter: null } }));
    expect(mocks.billing).toHaveBeenCalledWith(expect.objectContaining({ input: { includeLiveData: false, includeProviderInventory: true } }));
});

it("times out billing separately, continues telemetry, and recovers on a billing-only retry", async () => {
    mocks.resources.mockResolvedValue(inventory(true));
    mocks.billing.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Billing readings timed out");
    expect(container.querySelector('[data-label="Billing"]')?.textContent).toBe("Unavailable");
    expect(container.textContent).toContain("47.7%");
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    expect(mocks.billing).toHaveBeenCalledTimes(1);
    await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === "Retry billing")!.click());
    expect(mocks.resources).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-label="Billing"]')?.textContent).toContain("$12.32");
});

it("retains and labels stale billing independently of successful telemetry refreshes", async () => {
    mocks.resources.mockResolvedValue(inventory(true));
    mocks.billing.mockResolvedValueOnce({ ...inventory(true), liveDataIncluded: false })
        .mockRejectedValueOnce(new Error("Provider unavailable"));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Showing the last billing readings");
    expect(container.querySelector('[data-label="Billing"]')?.textContent).toContain("$12.32");
    expect(container.textContent).toContain("47.7%");
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("ignores old billing after new inventory arrives and aborts billing on unmount", async () => {
    const old = deferred();
    mocks.resources.mockImplementation(async () => inventory(true, "host-b"));
    mocks.billing.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ ...inventory(true, "host-b"), liveDataIncluded: false });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    const signal = mocks.billing.mock.calls[0][0].signal as AbortSignal;
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory(false, "host-b")} />));
    expect(signal.aborted).toBe(true);
    await act(async () => old.resolve({ ...inventory(true), liveDataIncluded: false }));
    expect(container.textContent).toContain("host-b");
    expect(container.textContent).not.toContain("host-a");
    const currentSignal = mocks.billing.mock.calls[1][0].signal as AbortSignal;
    await act(async () => root.render(null));
    expect(currentSignal.aborted).toBe(true);
});

function host(name: string, hostResources: HostingAdminHostResources, slotIndex: number, updating = false): HostingAdminVpsHost {
    return {
        provider: "ovhcloud-vps",
        name,
        locationId: "os-us-east-va-2",
        countryCode: "US",
        region: null,
        totalSlots: 3,
        runningServers: 1,
        availableServers: 2,
        occupiedSlots: [{
            slotIndex,
            gamePort: 4200 + slotIndex,
            serverId: `server-${slotIndex}`,
            displayName: slotIndex === 0 ? "testserver" : "Joke's Cool Server",
            ownerDiscordUserId: "owner-1",
            operationState: "running",
            resources: {
                observedAt: "2026-09-10T18:00:00.000Z",
                sampleDurationMs: 250,
                cpuVcpus: 1.16,
                cpuLimitVcpus: 2,
                memoryUsedBytes: 1_352_917_606,
                memoryLimitBytes: 3_221_225_472,
            },
        }],
        cost: { priceInMicrocents: 1_232_000_000, currencyCode: "USD", duration: "P1M", interval: 1 },
        expirationDate: "2027-08-30T20:52:00.000Z",
        autoRenew: true,
        providerCheckedAt: "2026-09-10T18:00:00.000Z",
        resources: hostResources,
        runnerOnboarding: { state: "succeeded", progressStage: "runner-active", errorCode: null, sourceCommit: "target-source", updatedAt: "2026-09-10T18:00:00.000Z" },
        runnerUpdate: updating ? {
            state: "running",
            progressStage: "verifying-capabilities",
            errorCode: null,
            targetSourceCommit: "target-source",
            priorSourceCommit: "prior-source",
            updatedAt: "2026-09-10T18:00:00.000Z",
        } : null,
    };
}

function resources(used: number, free: number): HostingAdminHostResources {
    return {
        observedAt: "2026-09-10T18:00:00.000Z",
        uptimeSeconds: 900_000,
        cpuPercent: 47.7,
        memoryUsedBytes: 2_791_728_742,
        memoryTotalBytes: 12_240_000_000,
        diskUsedBytes: used * 1024,
        diskFreeBytes: free * 1024,
        diskTotalBytes: 100 * 1024,
    };
}

it("omits the growth warning for legacy and ordinary onboarding failures", async () => {
    mocks.resources.mockReturnValue(new Promise(() => {}));
    const initial = inventory();
    const legacy = initial.hosts[0].runnerOnboarding!;
    legacy.progressStage = "growth-failed";
    legacy.errorCode = "onboarding_lease_lost";
    initial.hosts.push({ ...initial.hosts[0], name: "host-b", runnerOnboarding: {
        ...legacy, state: "failed", failure: { kind: "onboarding", progressStage: "host-hardening" },
    } });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={initial} />));
    expect(container.querySelector('[aria-label="Slot growth failed"]')).toBeNull();
    expect(container.textContent).not.toContain("Existing slots still serve");
});

it.each([null, "<b>stage</b>"])("shows a growth failure as text separately from hosts out of admission (stage %s)", async progressStage => {
    mocks.resources.mockReturnValue(new Promise(() => {}));
    const initial = inventory();
    initial.hosts[0].runnerOnboarding = {
        ...initial.hosts[0].runnerOnboarding!, progressStage: "growth-failed", errorCode: "<i>code</i>",
        failure: { kind: "growth", progressStage },
    };
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={initial} />));
    const alert = container.querySelector('[aria-label="Slot growth failed"]')!;
    expect(alert.textContent).toContain(`host-a (OVHcloud) · Stage ${progressStage ?? "unknown"} · Error <i>code</i>`);
    expect(alert.querySelector("code *")).toBeNull();
    expect(container.textContent).not.toContain("out of admission");
});

it("opens with the out-of-admission banner when a host's onboarding failed", async () => {
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockReturnValue(new Promise(() => {}));
    const initial = inventory();
    const failed = { ...initial, hosts: initial.hosts.map(item => ({ ...item, runnerOnboarding: {
        state: "failed" as const, progressStage: "slot-3-isolated-apply", errorCode: "runner_onboarding_isolation_failed",
        sourceCommit: "target-source", updatedAt: "2026-10-23T00:53:36.115Z" } })) };
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={failed} />));
    const alert = container.querySelector('[role="alert"][aria-label="VPS hosts with a failed onboarding"]');
    expect(alert?.textContent).toContain("host-a (OVHcloud): Failed at slot-3-isolated-apply with runner_onboarding_isolation_failed");
});

/** Stubs the native modal dialog methods jsdom lacks. */
function stubDialog() {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
}

/** Clicks the page button with the given label. */
async function openFrom(label: string) {
    const trigger = [...container.querySelectorAll("button")].find(button => button.textContent === label)!;
    await act(async () => trigger.click());
}

const AVAILABLE = { provider: "contabo-vps" as const, serviceName: "203779521", label: "Contabo VPS · 203779521" };

const BENELUX: HostingRegionCatalogRead = { regions: [{ region: "benelux", placement: { countryCodes: ["NL"] }, available: false }], error: null };
const UNREADABLE: HostingRegionCatalogRead = { regions: null, error: "The operation is not supported." };

const TRIGGERS = { "Onboard VPS": "Provider account", "Add manual VPS": "Manual entry" } as const;

it.each([
    ["Onboard VPS", "Add manual VPS", BENELUX, "Add manual VPS"],
    ["Add manual VPS", "Onboard VPS", BENELUX, "Add manual VPS"],
    ["Add manual VPS", "Onboard VPS", UNREADABLE, "Unavailable"],
] as const)("opens the Add capacity dialog from %s on its own tab, closes it, then reopens it from %s on that tab", async (label, otherLabel, hostingRegions, manualSubmit) => {
    stubDialog();
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockResolvedValue({ ...inventory(), availableHosts: [AVAILABLE] });
    const listed = { ...inventory(), manualEntryProviders: [{ provider: "hosthatch-vps", displayName: "HostHatch VPS" }] };
    await act(async () => root.render(<VpsView hostingRegions={hostingRegions} inventory={listed} />));
    expect([...container.querySelectorAll("button")].find(button => button.textContent === label)!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(container.querySelector("dialog")).toBeNull();
    await openFrom(label);
    const dialog = container.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(TRIGGERS[label]);
    // The provider tab lists the billing read's unregistered hosts; the manual tab, the inventory's manual-entry providers and the catalog read.
    expect(dialog.querySelector('select[name="host"] option[value*="203779521"]')).not.toBeNull();
    expect(dialog.querySelector<HTMLSelectElement>('select[name="provider"]')!.value).toBe("hosthatch-vps");
    const manual = dialog.querySelectorAll<HTMLElement>('[role="tabpanel"]')[1]!;
    expect(manual.querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent).toBe(manualSubmit);
    await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    expect(container.querySelector("dialog")).toBeNull();
    await openFrom(otherLabel);
    expect(container.querySelector('dialog [role="tab"][aria-selected="true"]')?.textContent).toBe(TRIGGERS[otherLabel]);
});

it("shows a billing response without a host list as a failed read in the banner and the dialog", async () => {
    stubDialog();
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockResolvedValue({ ...inventory(), availableHosts: "not-a-list" });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Billing unavailable. The provider account inventory response did not list hosts.");
    expect(container.textContent).not.toContain("available to onboard");
    await openFrom("Onboard VPS");
    const provider = container.querySelector<HTMLElement>('dialog [role="tabpanel"]:not([hidden])')!;
    expect(provider.textContent).toContain("Provider account inventory is unavailable, so unregistered VPS products cannot be listed");
    expect(provider.textContent).toContain("The provider account inventory response did not list hosts.");
    expect(provider.querySelector<HTMLButtonElement>('button[type="submit"]')!.textContent).toBe("Unavailable");
});

it("retries the billing read from the Provider account tab", async () => {
    stubDialog();
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockRejectedValueOnce(new Error("Billing provider timed out.")).mockResolvedValueOnce({ ...inventory(), availableHosts: [AVAILABLE] });
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    await openFrom("Onboard VPS");
    const retry = [...container.querySelectorAll<HTMLButtonElement>("dialog button")].find(button => button.textContent === "Retry provider inventory")!;
    await act(async () => retry.click());
    expect(mocks.billing).toHaveBeenCalledTimes(2);
    expect(container.querySelector<HTMLSelectElement>('dialog select[name="host"]')!.value).toContain("203779521");
});

it("keeps billing and the open Add capacity dialog across a server refresh while the refreshed inventory replaces stale resources", async () => {
    stubDialog();
    mocks.resources.mockResolvedValueOnce(inventory(true)).mockReturnValue(new Promise(() => {}));
    mocks.billing.mockResolvedValueOnce({ ...inventory(), availableHosts: [AVAILABLE] }).mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.textContent).toContain("1 authenticated provider VPS is available to onboard.");
    await openFrom("Onboard VPS");
    const focused = document.activeElement;
    // router.refresh() after onboarding hands the view a new registered inventory with the new host.
    const refreshed = { ...inventory(), hosts: [...inventory().hosts, inventory(false, "host-new").hosts[0]!] };
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={refreshed} />));
    expect(container.textContent).toContain("host-new");
    expect(container.textContent).toContain("Loading live resource readings");
    expect(container.textContent).not.toContain("Loading billing readings");
    expect(container.textContent).toContain("1 authenticated provider VPS is available to onboard.");
    const dialog = container.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Provider account");
    expect(document.activeElement).toBe(focused);
});

it("keeps the last billing host list and its error when the read after a server refresh fails", async () => {
    mocks.resources.mockReturnValue(new Promise(() => {}));
    mocks.billing.mockResolvedValueOnce({ ...inventory(), availableHosts: [AVAILABLE] }).mockRejectedValueOnce(new Error("Billing provider timed out."));
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(container.textContent).toContain("1 authenticated provider VPS is available to onboard.");
    // The refreshed inventory reads billing again at once; that read fails.
    await act(async () => root.render(<VpsView hostingRegions={NO_REGIONS} inventory={inventory()} />));
    expect(mocks.billing).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("1 authenticated provider VPS is available to onboard.");
    expect(container.textContent).toContain("Showing the last billing readings");
    stubDialog();
    await openFrom("Onboard VPS");
    const provider = container.querySelector<HTMLElement>('dialog [role="tabpanel"]:not([hidden])')!;
    expect(provider.querySelector('[role="status"]')!.textContent).toContain("Showing the last provider account inventory");
    expect(provider.querySelector<HTMLSelectElement>('select[name="host"]')!.value).toContain("203779521");
});
