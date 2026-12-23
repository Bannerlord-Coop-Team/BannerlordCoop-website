import { renderToReadableStream } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn(), auth: vi.fn(), request: vi.fn(), accounts: vi.fn(), account: vi.fn(), ownerLabels: vi.fn(), picker: vi.fn(), tables: vi.fn(), vps: vi.fn(), observations: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerReadSession: mocks.session, getSupabaseServerViewer: mocks.auth }));
vi.mock("@/app/lib/supabase/users", async importOriginal => ({
    ...await importOriginal<typeof import("@/app/lib/supabase/users")>(),
    listWebsiteAccounts: mocks.accounts, getWebsiteAccount: mocks.account,
}));
vi.mock("@/app/lib/supabase/admin", () => ({
    getSupabaseAdminClient: () => ({ rpc: mocks.ownerLabels }),
}));
vi.mock("@/app/lib/control-plane/server-read", () => ({ readControlPlaneAdmin: mocks.request }));
vi.mock("@/app/lib/control-plane/release-observations", () => ({ recordReleaseFirstObservations: mocks.observations }));
vi.mock("@/app/components/admin/VpsView", async importOriginal => {
    const { VpsView } = await importOriginal<typeof import("@/app/components/admin/VpsView")>();
    return { VpsView: (props: Parameters<typeof VpsView>[0]) => {
        mocks.vps(props);
        return <VpsView {...props} />;
    } };
});
vi.mock("@/app/components/admin/SearchableCombobox", async importOriginal => {
    const { SearchableCombobox } = await importOriginal<typeof import("@/app/components/admin/SearchableCombobox")>();
    return { SearchableCombobox: (props: Parameters<typeof SearchableCombobox>[0]) => {
        mocks.picker(props);
        return <SearchableCombobox {...props} />;
    } };
});
vi.mock("@/app/components/admin/RefreshReleaseCatalog", () => ({ RefreshReleaseCatalog: () => null }));
vi.mock("next/navigation", async importOriginal => ({
    ...await importOriginal<typeof import("next/navigation")>(), useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/app/components/admin/ControlPlaneReadTables", async importOriginal => {
    const actual = await importOriginal<typeof import("@/app/components/admin/ControlPlaneReadTables")>();
    return {
        JobsReadTable: (props: Parameters<typeof actual.JobsReadTable>[0]) => {
            mocks.tables("jobs", props);
            return <actual.JobsReadTable {...props} />;
        },
        AuditReadTable: (props: Parameters<typeof actual.AuditReadTable>[0]) => {
            mocks.tables("audit", props);
            return <actual.AuditReadTable {...props} />;
        },
    };
});
import ControlPlaneAdminPage from "./page";
import fleetStatusCapture from "../../../../tests/fixtures/hosting-admin-fleet-status-v1.json";
import { readWebsiteOwnerLabels } from "@/app/lib/supabase/users";
import { ControlPlaneAdminError } from "@/app/lib/control-plane/client";
import type { HostingAdminVpsHost } from "@/app/lib/control-plane/types";
import { hostingRegionCatalogPayload } from "../../../../supabase/functions/_shared/hosting-regions";

beforeEach(() => {
    vi.resetAllMocks();
    mocks.observations.mockImplementation(async builds => builds.map((build: object) => ({ ...build, firstObservedAt: "2026-09-28T12:00:00.000Z" })));
    mocks.session.mockResolvedValue({ impersonating: false, session: { access_token: "test-admin-token", user: { id: "admin", app_metadata: { role: "Member" } } } });
    mocks.auth.mockResolvedValue({ user: { id: "admin", app_metadata: { role: "Admin" } }, accessToken: "test-admin-token" });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        return {
        fleet: { running: 5, stopped: 0, suspended: 0, provisioning: 0, failedOrDegraded: 0,
            activeJobs: 0, agentUnhealthyOrUnknown: 0, pendingDeletion: 0, backupFailures: 0,
            managedVpsCount: 1, usedQuota: 5, totalSlots: 6, availableSlots: 1,
            observability: { recentJobFailures: 2 }, provider: {}, lastReconciledAt: null },
        controls: { provisioningPaused: false, startsPaused: false, backupsPaused: false, maintenancePaused: false,
            nightlyRolloutsPaused: false, reason: "Current control reason" },
        jobs: { items: [], nextCursor: null },
    }; });
});

it("renders Overview from its compact current response without fetching account or server directories", async () => {
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("Fleet capacity and reconciliation");
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(html).toContain("Current control reason");
    expect(html).toContain("Recent jobs");
    expect(html).not.toContain("The control plane view could not be loaded");
    expect(mocks.request.mock.calls).toEqual([[{ accessToken: "test-admin-token", operation: "overview", input: { compact: true }, signal: expect.any(AbortSignal), expectedUserId: "admin", requireOrdinarySession: true, onAuthenticated: expect.any(Function) }]]);
    expect(mocks.accounts).not.toHaveBeenCalled();
});

it.each([true, false])("shows the VPS out-of-admission tile only when the control plane reports onboarding counts: reported=%s", async reported => {
    const base = await mocks.request.getMockImplementation()!({ onAuthenticated: () => undefined });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        return { ...base, fleet: { ...base.fleet, observability: { recentJobFailures: 2,
            ...(reported ? { vpsOnboarding: { active: 2, failed: 1, stuck: 1 } } : {}) } } };
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html.includes("VPS out of admission")).toBe(reported);
    if (reported) {
        // The tile itself: active + failed hosts, linking to the VPS tab.
        const tile = /<a [^>]*aria-label="VPS out of admission: [^"]*"[^>]*>/.exec(html)?.[0] ?? "";
        expect(tile).toContain('aria-label="VPS out of admission: 3. ');
        expect(tile).toContain("1 failed, 1 stuck waiting to retry. Open VPS hosts.");
        expect(tile).toContain('href="/admin/control-plane?view=vps"');
    }
});

it.each([[true, "Delivered"], [false, "Not delivered"], [undefined, null]])("says whether operator alerts are delivered only when the control plane reports it: %s", async (operatorAlertsEnabled, value) => {
    const base = await mocks.request.getMockImplementation()!({ onAuthenticated: () => undefined });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        return { ...base, fleet: { ...base.fleet, ...(operatorAlertsEnabled === undefined ? {} : { operatorAlertsEnabled }) } };
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html.includes("Operator alerts")).toBe(value !== null);
    if (value !== null) expect(html).toContain(`>${value}<`);
});

it.each([true, false])("server detail resolves only its displayed account, with an ID fallback: available=%s", async available => {
    const ownerAccountId = "11111111-1111-4111-8111-111111111111";
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        return { dashboard: { server: { serverId: "22222222-2222-4222-8222-222222222222", displayName: "Test campaign",
            ownerAccountId, ownerDiscordUserId: ownerAccountId, operationState: "stopped", friendlyRegion: "germany",
            desiredState: "stopped", observedVmState: "running", observedGameState: "stopped", provider: "ovhcloud-vps", releaseChannel: "stable" },
        activeJob: null, activeSave: null, installedBuild: null, desiredBuild: null, runtime: null },
        backups: { items: [] }, audit: { items: [] } };
    });
    if (available) mocks.account.mockResolvedValue({ accountId: ownerAccountId, label: "owner@example.test" });
    else mocks.account.mockRejectedValue(new Error("Auth account unavailable"));
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "server", serverId: "22222222-2222-4222-8222-222222222222" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain(available ? "owner@example.test" : ownerAccountId);
    // Server detail has no tab of its own, so the Servers tab stays current.
    expect([...html.matchAll(/<a [^>]*aria-current="page"[^>]*href="\/admin\/control-plane\?view=([a-z]+)"/gu)].map(([, view]) => view)).toEqual(["servers"]);
    expect(mocks.account).toHaveBeenCalledExactlyOnceWith(ownerAccountId);
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.request).toHaveBeenCalledTimes(1);
});

it("renders both complete release groups from one catalog request without account lookups", async () => {
    const build = { buildId: "stable-v0.1.10", channel: "stable", version: "v0.1.10", sourceRevision: "registry-observed",
        supportedGameVersion: "v1.4.8", validationState: "validated", publishedAt: "2026-09-30T00:00:00.000Z",
        updatedAt: "2026-09-30T00:00:00.000Z", currentChannel: true,
        registryMetadata: { versionTag: "v0.1.10", clientRevision: "a".repeat(40), serverRevision: "b".repeat(40) } };
    mocks.request.mockResolvedValue({
        stable: { items: [build], nextCursor: null },
        nightly: { items: [{ ...build, buildId: "nightly-v0.1.11", channel: "nightly", version: "v0.1.11",
            requiredClientModVersion: "v0.1.11", registryMetadata: { ...build.registryMetadata, versionTag: "v0.1.11-nightly" } }], nextCursor: null },
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "releases" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("v0.1.10"); expect(html).toContain("v0.1.11");
    expect(html.replaceAll("<!-- -->", "")).toContain("Current Public");
    expect(html.replaceAll("<!-- -->", "")).toContain("Current Nightly");
    expect(html).toContain("First observed");
    expect(html).toContain('dateTime="2026-09-28T12:00:00.000Z"');
    expect(html).not.toContain('dateTime="2026-09-30T00:00:00.000Z"');
    expect(mocks.observations).toHaveBeenCalledTimes(1);
    expect(html).not.toContain("The control plane view could not be loaded");
    expect(mocks.request.mock.calls).toEqual([[{ accessToken: "test-admin-token", operation: "release-catalog",
        input: { stableCursor: null, nightlyCursor: null, limit: 100 }, signal: expect.any(AbortSignal), expectedUserId: "admin", requireOrdinarySession: true, onAuthenticated: expect.any(Function) }]]);
    expect(mocks.accounts).not.toHaveBeenCalled();
});

it("follows both release channel cursors", async () => {
    const build = { buildId: "stable-v0.1.10", channel: "stable", version: "v0.1.10", sourceRevision: "registry-observed",
        supportedGameVersion: "v1.4.8", validationState: "validated", publishedAt: "2026-09-30T00:00:00.000Z", updatedAt: "2026-09-30T00:00:00.000Z",
        registryMetadata: { versionTag: "v0.1.10", clientRevision: "a".repeat(40), serverRevision: "b".repeat(40) } };
    mocks.request.mockImplementation(async request => request.input.stableCursor === null
        ? { stable: { items: Array(100).fill(build), nextCursor: "stable-2" }, nightly: { items: Array(100).fill({ ...build, channel: "nightly" }), nextCursor: "nightly-2" } }
        : { stable: { items: [build], nextCursor: null }, nightly: { items: [], nextCursor: null } });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "releases" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls.map(([request]) => request.input)).toEqual([
        { stableCursor: null, nightlyCursor: null, limit: 100 },
        { stableCursor: "stable-2", nightlyCursor: "nightly-2", limit: 100 },
    ]);
    expect(html).not.toContain("reached the five-page read budget");
});

it("renders Operations with create-server capacity choices and no provider-account read", async () => {
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        if (request.operation === "overview") return { controls: {}, servers: { items: [] }, jobs: { items: [] } };
        if (request.operation === "servers" || request.operation === "jobs") return { items: [], nextCursor: null };
        if (request.operation === "vps-hosts") return {
            availableHosts: [],
            hosts: [{ provider: "vpstc-vps", locationId: "nyc", countryCode: "US", region: null, availableServers: 1, totalSlots: 1 },
                { provider: "ovhcloud-vps", locationId: "os-us-east-va-2", countryCode: "US", region: null, availableServers: 1, totalSlots: 2 }] };
        // Only US-East has a free slot in the stored catalog, so it is the only Create region offered.
        if (request.operation === "hosting-regions") return { revision: 4, updatedAt: "2026-10-09T12:00:00.000Z", updatedBy: "supabase:admin",
            regions: hostingRegionCatalogPayload()
                .filter((entry) => entry.region === "us-west" || entry.region === "us-east")
                .map((entry) => ({ ...entry, available: entry.region === "us-east" })) };
        throw new Error("Unexpected read");
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "operations" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).not.toContain("Hosting regions");
    expect(html).not.toContain("Publish website regions");
    const createCard = cardHtml(html, "create-server");
    expect(mocks.picker.mock.calls.filter(([picker]) => picker.name === "friendlyRegion").map(([picker]) => picker.options))
        .toEqual([[{ value: "us-east", label: "US-East" }]]);
    // Only providers holding a registered VPS can be pinned, named, in catalog order, after the empty "any" choice.
    expect(createCard).toContain('<option value="" selected="">Any provider</option><option value="ovhcloud-vps">OVHcloud</option><option value="vpstc-vps">VPS.TC</option></select>');
    expect(html).not.toContain("The control plane view could not be loaded");
    // Create server needs only registered hosts, so Operations no longer reads provider account inventory.
    expect(mocks.request.mock.calls.filter(([request]) => request.operation === "vps-hosts")).toEqual([[{
        accessToken: "test-admin-token", operation: "vps-hosts", signal: expect.any(AbortSignal), expectedUserId: "admin", requireOrdinarySession: true, onAuthenticated: expect.any(Function),
        input: { includeLiveData: false },
    }]]);
    expect(mocks.request.mock.calls.filter(([request]) => request.operation === "hosting-regions")).toEqual([[expect.objectContaining({ operation: "hosting-regions", input: {} })]]);
    // Update server always follows the channel, so Operations reads no release catalog.
    expect(mocks.request.mock.calls.map(([request]) => request.operation).sort()).toEqual(["hosting-regions", "jobs", "overview", "servers", "vps-hosts"]);
});

it("keeps Operations usable when the stored hosting-region catalog cannot be read", async () => {
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        if (request.operation === "overview") return { controls: {}, servers: { items: [] }, jobs: { items: [] } };
        if (request.operation === "servers" || request.operation === "jobs") return { items: [], nextCursor: null };
        if (request.operation === "vps-hosts") return { availableHosts: [], hosts: [] };
        throw new ControlPlaneAdminError("unsupported_operation", "The operation is not supported.");
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "operations" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("The operation is not supported.");
    expect(html).not.toContain("Publish website regions");
    expect(cardHtml(html, "create-server")).toContain("Regions are unavailable: The operation is not supported.");
});

it("reads only the base inventory and region catalog for the VPS view", async () => {
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        if (request.operation === "vps-hosts") return { liveDataIncluded: false, controlPlaneHost: null, hosts: [], availableHosts: [], nextCursor: null };
        if (request.operation === "hosting-regions") return { regions: hostingRegionCatalogPayload().map((entry) => ({ ...entry, available: false })) };
        throw new Error("Unexpected read");
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "vps" }) }));
    await stream.allReady;
    expect(mocks.request.mock.calls.map(([request]) => [request.operation, request.input])).toEqual([
        ["vps-hosts", { includeLiveData: false, includeProviderInventory: false, storedAfter: null }], ["hosting-regions", {}],
    ]);
});

/** The server-rendered markup of one operation card, located by its anchor id. */
function cardHtml(html: string, operation: string) {
    const start = html.indexOf(`id="${operation}"`);
    expect(start).toBeGreaterThan(-1);
    return html.slice(start, html.indexOf("</article>", start));
}

it("opens Capacity without querying region availability and leaves the fleet capacity read to the browser", async () => {
    mocks.request.mockImplementation(async request => {
        if (request.operation !== "overview") throw new Error("Unexpected Capacity page read");
        request.onAuthenticated();
        return {};
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "capacity" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    const tabs = [...html.matchAll(/<a [^>]*href="\/admin\/control-plane\?view=([a-z]+)"[^>]*>/gu)];
    expect(tabs.map(([, view]) => view)).toEqual(["overview", "vps", "servers", "jobs", "releases", "audit", "operations", "relocate", "placement", "capacity", "notices"]);
    expect(tabs.find(([, view]) => view === "capacity")![0]).toContain('aria-current="page"');
    expect(html).toMatch(/view=capacity"[^>]*>(?:<svg[^]*?<\/svg>)?\s*(?:<!-- -->)?\s*Capacity<\/a>/u);
    expect(html).toContain("Fleet capacity");
    expect(html).toContain("Loading fleet capacity…");
    expect(html).not.toContain("The control plane view could not be loaded");
    expect(mocks.request.mock.calls).toEqual([[expect.objectContaining({
        operation: "overview", input: { compact: true }, requireOrdinarySession: true,
    })]]);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.accounts).not.toHaveBeenCalled();
});

it("withholds the page and account directory until Oracle confirms fresh identity and authority", async () => {
    const gate = Promise.withResolvers<void>();
    mocks.request.mockImplementation(async request => {
        await gate.promise;
        request.onAuthenticated();
        return { items: [], nextCursor: null };
    });
    let rendered = false;
    const page = ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "servers" }) });
    void page.then(() => { rendered = true; });
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(rendered).toBe(false);
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.auth).not.toHaveBeenCalled();
    gate.resolve();
    await page;
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.auth).not.toHaveBeenCalled();
});

it.each(["revoked", "member", "mismatched"])("aborts and does not render early data for a %s viewer", async kind => {
    mocks.request.mockRejectedValue(new Error("Oracle did not confirm authority"));
    mocks.auth.mockImplementation(async () => {
        if (kind === "revoked") throw new Error("revoked");
        return { user: { id: "admin", app_metadata: { role: kind === "member" ? "Member" : "Admin" } }, accessToken: kind === "mismatched" ? null : "test-admin-token" };
    });
    await expect(ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "servers" }) })).rejects.toThrow();
    expect(mocks.request.mock.calls[0][0].signal.aborted).toBe(true);
    expect(mocks.accounts).not.toHaveBeenCalled();
});

it.each([true, false])("labels only owners in the paged VPS inventory: occupied=%s", async occupied => {
    const ownerAccountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const linkedAccountId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const otherAccountId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const ownerDiscordId = "111111111111111111";
    const linkedDiscordId = "222222222222222222";
    const legacyDiscordId = "333333333333333333";
    const email = "slot-owner@example.test";
    const otherEmail = "unrelated@example.test";
    const slot = (name: string, ownerDiscordUserId: string, ownerAccountId: string | null, slotIndex: number) => ({
        slotIndex, gamePort: 7210 + slotIndex, serverId: `server-${name}`, displayName: name,
        ownerDiscordUserId, ownerAccountId, operationState: "running",
    });
    const options = { operation: "vps-hosts", accessToken: "test-admin-token", signal: expect.any(AbortSignal),
        expectedUserId: "admin", requireOrdinarySession: true, onAuthenticated: expect.any(Function) };
    const host = (name: string): HostingAdminVpsHost => ({
        name, provider: "ovhcloud-vps", locationId: "us-east-va", countryCode: "US", region: null,
        occupiedSlots: [], totalSlots: 1, availableServers: 1, runningServers: 0,
        resources: null, cost: null, expirationDate: null, autoRenew: null, providerCheckedAt: null,
        runnerOnboarding: null, runnerUpdate: null,
    });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        if (request.operation === "hosting-regions") return { revision: 1, regions: hostingRegionCatalogPayload() };
        const cursor = request.input.storedAfter;
        if (cursor !== null && cursor !== "stored-continuation") throw new Error("Unexpected VPS cursor");
        const firstPage = cursor === null;
        const entry = host(firstPage ? "first-vps" : "last-vps");
        if (occupied) entry.occupiedSlots = firstPage
            ? [slot("Campaign", ownerDiscordId, ownerAccountId, 0)]
            : [slot("Another campaign", ownerDiscordId, ownerAccountId, 0),
                slot("Linked campaign", linkedAccountId, linkedAccountId, 1),
                slot("Legacy campaign", legacyDiscordId, null, 2)];
        return { liveDataIncluded: false, availableHosts: [], controlPlaneHost: null,
            hosts: [entry], nextCursor: firstPage ? "stored-continuation" : null };
    });
    mocks.accounts.mockResolvedValue({ users: [{
        accountId: otherAccountId, email: otherEmail, label: otherEmail, discordUserId: null,
    }], truncated: false });
    mocks.ownerLabels.mockResolvedValue({ error: null, data: [
        { account_id: ownerAccountId, label: email },
        { account_id: linkedAccountId, label: linkedDiscordId },
    ] });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "vps" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("first-vps");
    expect(html).toContain("last-vps");
    expect(mocks.vps).toHaveBeenCalledTimes(1);
    const [clientProps] = mocks.vps.mock.calls[0];
    expect(clientProps).not.toHaveProperty("accounts");
    expect(JSON.stringify(clientProps)).not.toContain(otherEmail);
    expect(html).not.toContain(otherEmail);
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.account).not.toHaveBeenCalled();
    expect(mocks.ownerLabels.mock.calls).toEqual(occupied
        ? [["admin_vps_owner_labels", { p_account_ids: [ownerAccountId, linkedAccountId] }]]
        : []);
    if (occupied) {
        expect(clientProps.ownerLabels).toEqual({ [ownerAccountId]: email, [linkedAccountId]: linkedDiscordId });
        expect(html).toContain(`${email} (Campaign)`);
        expect(html).toContain(`${email} (Another campaign)`);
        expect(html).toContain(`${linkedDiscordId} (Linked campaign)`);
        expect(html).toContain(`${legacyDiscordId} (Legacy campaign)`);
    } else {
        expect(clientProps.ownerLabels).toEqual({});
        expect(html).not.toContain(email);
    }
    expect(mocks.request.mock.calls.filter(([request]) => request.operation === "vps-hosts")).toEqual(
        [null, "stored-continuation"].map(storedAfter => [{ ...options,
            input: { includeLiveData: false, includeProviderInventory: false, storedAfter },
        }]));
});

it("looks up all occupied account IDs in bounded batches", async () => {
    const ids = Array.from({ length: 1001 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`);
    mocks.ownerLabels
        .mockResolvedValueOnce({ error: null, data: [{ account_id: ids[0], label: null }] })
        .mockResolvedValueOnce({ error: null, data: [{ account_id: ids[1000], label: "111111111111111111" }] });
    await expect(readWebsiteOwnerLabels(ids)).resolves.toEqual({ [ids[1000]]: "111111111111111111" });
    expect(mocks.ownerLabels.mock.calls).toEqual([
        ["admin_vps_owner_labels", { p_account_ids: ids.slice(0, 1000) }],
        ["admin_vps_owner_labels", { p_account_ids: ids.slice(1000) }],
    ]);
});

it("never renders the VPS view, where the slot decommission controls live, for a member", async () => {
    mocks.request.mockRejectedValue(new Error("Oracle did not confirm authority"));
    mocks.auth.mockResolvedValue({ user: { id: "admin", app_metadata: { role: "Member" } }, accessToken: "test-admin-token" });
    await expect(ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "vps" }) })).rejects.toThrow();
    // Only the view's reads start, and each is cancelled; no slot decommission request is ever sent.
    expect(mocks.request.mock.calls.map(([request]) => request.operation).sort()).toEqual(["hosting-regions", "vps-hosts"]);
    for (const [request] of mocks.request.mock.calls) expect(request.signal.aborted).toBe(true);
    expect(mocks.account).not.toHaveBeenCalled();
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.ownerLabels).not.toHaveBeenCalled();
});

it("consumes early read failures and preserves the ordinary error UI after authentication", async () => {
    mocks.request.mockRejectedValue(new Error("endpoint unavailable"));
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) }));
    await stream.allReady;
    expect(await new Response(stream).text()).toContain("The control plane view could not be loaded.");
});


it.each(["overview", "servers", "server", "vps", "jobs", "releases", "audit", "operations", "capacity"])("cancels every %s request on failed viewer validation and starts only read operations", async view => {
    mocks.request.mockRejectedValue(new Error("Oracle did not confirm authority"));
    mocks.auth.mockRejectedValue(new Error("session context unavailable"));
    await expect(ControlPlaneAdminPage({ searchParams: Promise.resolve({ view, serverId: "test-server" }) })).rejects.toThrow("session context unavailable");
    expect(mocks.observations).not.toHaveBeenCalled();
    expect(mocks.request.mock.calls.length).toBeGreaterThan(0);
    for (const [request] of mocks.request.mock.calls) {
        expect(["overview", "servers", "server-dashboard", "vps-hosts", "jobs", "release-catalog", "audit", "hosting-regions"]).toContain(request.operation);
        expect(request.signal.aborted).toBe(true);
        expect(request.accessToken).toBe("test-admin-token");
    }
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.tables).not.toHaveBeenCalled();
});


it("releases the authenticated shell while the early read is still pending", async () => {
    const pendingRead = Promise.withResolvers<unknown>();
    mocks.request.mockImplementation(request => { request.onAuthenticated(); return pendingRead.promise; });
    const page = await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "servers" }) });
    expect(page).toBeDefined();
    expect(mocks.accounts).not.toHaveBeenCalled();
    pendingRead.resolve({ items: [], nextCursor: null });
    await Promise.resolve(); await Promise.resolve();
    expect(mocks.auth).not.toHaveBeenCalled();
});


it("projects only displayed job fields and preserves the fresh failed-attempt controls", async () => {
    const updatedAt = "2026-09-30T00:00:00.000Z";
    const job = { jobId: "job-fixture", action: "backup", state: "failed", serverId: "44444444-4444-4444-8444-444444444444",
        progressStage: "failed", errorCode: "backup_failed", attemptCount: 2, maximumAttempts: 3, updatedAt,
        failureAcknowledgedAt: null, failureAcknowledgedBy: "undisplayed-actor", authority: "undisplayed-authority",
        createdAt: "undisplayed-created", runAt: "undisplayed-run", unknownFutureField: "never-cross-the-boundary" };
    for (const acknowledged of [false, true]) {
        mocks.request.mockImplementation(async request => ({
            items: request.input?.cursor ? [] : [{ ...job, failureAcknowledgedAt: acknowledged ? updatedAt : null }],
            nextCursor: `next-${request.input?.cursor ?? "first"}`,
        }));
        const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "jobs", state: "failed" }) }));
        await stream.allReady;
        const html = await new Response(stream).text();
        expect(html).toContain("backup_failed"); expect(html).toContain("Older jobs");
        expect(html).toContain(acknowledged ? "Silenced" : "Acknowledge this exact failed attempt");
        const props = mocks.tables.mock.calls.at(-1)?.[1];
        expect(props.allowFailureAcknowledgement).toBe(true);
        expect(props.jobs).toEqual([{ jobId: job.jobId, action: job.action, state: job.state, serverLabel: "44444444…444444",
            progressStage: job.progressStage, errorCode: job.errorCode, attemptCount: 2, maximumAttempts: 3,
            updatedAt, failureAcknowledgedAt: acknowledged ? updatedAt : null }]);
        expect(JSON.stringify(props)).not.toContain("undisplayed");
        expect(JSON.stringify(props)).not.toContain("never-cross-the-boundary");
    }
    expect(mocks.request).toHaveBeenCalledTimes(10); expect(mocks.accounts).not.toHaveBeenCalled();
});

it("projects only displayed audit fields while retaining reasons and shortened identifiers", async () => {
    mocks.request.mockResolvedValue({ items: [{ eventId: "event-fixture", actorType: "administrator", actorId: "44444444-4444-4444-8444-444444444444",
        targetDiscordUserId: "undisplayed-target", targetServerId: null, action: "hosting.job.succeeded", reason: "Fresh audit reason",
        correlationId: "55555555-5555-5555-8555-555555555555", occurredAt: "2026-09-30T00:00:00.000Z", unknownFutureField: "never-cross-the-boundary" }], nextCursor: null });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "audit" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("Fresh audit reason"); expect(html).toContain("44444444…444444");
    expect(mocks.tables).toHaveBeenCalledExactlyOnceWith("audit", { events: [{ eventId: "event-fixture", actorType: "administrator", actorLabel: "44444444…444444",
        serverLabel: "—", action: "hosting.job.succeeded", reason: "Fresh audit reason", correlationLabel: "55555555…555555", occurredAt: "2026-09-30T00:00:00.000Z" }] });
    expect(mocks.accounts).not.toHaveBeenCalled();
});


it("does not start reads before session refresh and impersonation validation, or after validation fails", async () => {
    const session = Promise.withResolvers<unknown>();
    mocks.session.mockReturnValue(session.promise);
    const page = ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) });
    await Promise.resolve(); await Promise.resolve();
    expect(mocks.request).not.toHaveBeenCalled();
    session.reject(new Error("impersonation expired"));
    await expect(page).rejects.toThrow("impersonation expired");
    expect(mocks.request).not.toHaveBeenCalled(); expect(mocks.accounts).not.toHaveBeenCalled();
});

it("does not let a late concurrent read override failed fresh fallback authentication", async () => {
    const fallback = Promise.withResolvers<unknown>();
    mocks.auth.mockReturnValue(fallback.promise);
    const pending = Promise.withResolvers<unknown>();
    mocks.request.mockImplementation(request => request.operation === "overview" ? Promise.reject(new Error("unavailable")) : pending.promise);
    const page = ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "operations" }) });
    await vi.waitFor(() => expect(mocks.auth).toHaveBeenCalledOnce());
    for (const [request] of mocks.request.mock.calls) request.onAuthenticated();
    fallback.resolve({ user: null, accessToken: null });
    await expect(page).rejects.toThrow();
    expect(mocks.accounts).not.toHaveBeenCalled(); expect(mocks.tables).not.toHaveBeenCalled();
    pending.resolve({});
});


it("requests the ordinary-session guard unless impersonation was fully validated before the read", async () => {
    await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) });
    expect(mocks.request.mock.calls.at(-1)?.[0].requireOrdinarySession).toBe(true);
    mocks.session.mockResolvedValue({ impersonating: true, session: { access_token: "test-admin-token", user: { id: "admin" } } });
    await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) });
    expect(mocks.request.mock.calls.at(-1)?.[0].requireOrdinarySession).toBe(false);
    expect(mocks.auth).not.toHaveBeenCalled();
});

it.each([true, false])("separates sleeping counts only after CP supports them: %s", async supported => {
    const base = await mocks.request.getMockImplementation()!({ onAuthenticated: () => undefined });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        const { sleeping, ...fleet } = fleetStatusCapture.overview.response.fleet;
        return { ...base, fleet: { ...base.fleet, ...fleet, ...(supported ? { sleeping } : {}) } };
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "overview" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html.includes("Sleeping servers wake")).toBe(supported);
    expect(html.includes("Suspended (sleeping or hold)")).toBe(!supported);
    expect(html.includes("On hold")).toBe(supported);
    if (supported) {
        expect(html).toContain('aria-label="Sleeping: 5.');
        expect(html).toContain('aria-label="On hold: 5.');
    }
});


it("renders the fleet classification from the Servers response", async () => {
    const captured = fleetStatusCapture.servers;
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        expect(request).toMatchObject(captured.request);
        return { ...captured.response, items: captured.response.items.map((row, index) => ({
            ...row, serverId: String(index), ownerDiscordUserId: "123456789012345678",
            releaseChannel: "stable", provider: "ovhcloud-vps", updatedAt: "2026-12-10T07:31:00.000Z",
        })) };
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "servers" }) }));
    await stream.allReady;
    const html = await new Response(stream).text();
    const renderedRows = html.split("</tr>");
    const rowWith = (name: string) => renderedRows.find(row => row.includes(`>${name}</p>`));
    for (const name of ["Cold sleeper", "Native sleeper"]) {
        expect(rowWith(name)).toContain(">Sleeping — wakes when a player connects</span>");
    }
    for (const name of ["Native hold", "Admin hold", "Unconfirmed sleep", "Restored checkpoint", "Active payment grace"]) {
        expect(rowWith(name)).toContain(">On hold</span>");
    }
    expect(rowWith("Running")).toContain(">running</span>");
    expect(rowWith("Stopped")).toContain(">stopped</span>");
});

it("shows cold and native wakes as Waking on the Servers tab", async () => {
    const captured = fleetStatusCapture.servers;
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        return { ...captured.response, items: captured.response.items.filter(row => row.fleetStatus === "waking").map((row, index) => ({
            ...row, serverId: String(index), ownerDiscordUserId: "123456789012345678",
            releaseChannel: "stable", provider: "ovhcloud-vps", updatedAt: "2026-12-10T07:31:00.000Z",
        })) };
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({ searchParams: Promise.resolve({ view: "servers" }) }));
    await stream.allReady;
    const rows = (await new Response(stream).text()).split("</tr>");
    for (const name of ["Cold wake", "Native restoring", "Native unresolved"]) {
        expect(rows.find(row => row.includes(`>${name}</p>`))).toContain(">Waking</span>");
    }
});

it("renders an empty result for a Servers search without matches", async () => {
    const captured = fleetStatusCapture.emptyServers;
    mocks.accounts.mockResolvedValue({ users: [], truncated: false });
    mocks.request.mockImplementation(async request => {
        request.onAuthenticated();
        expect(request).toMatchObject(captured.request);
        return captured.response;
    });
    const stream = await renderToReadableStream(await ControlPlaneAdminPage({
        searchParams: Promise.resolve({ view: "servers", q: captured.request.input.filter.query }),
    }));
    await stream.allReady;
    expect(await new Response(stream).text()).toContain("No managed servers match this filter.");
});
