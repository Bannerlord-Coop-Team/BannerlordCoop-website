vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
import { renderToReadableStream } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onboardingSummary, ONBOARDING_TEST_ID } from "../../../tests/onboarding-fixtures";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), list: vi.fn(), onboarding: vi.fn(), publicList: vi.fn(), directory: vi.fn(), prepareAccount: vi.fn(), account: vi.fn(), navbar: vi.fn() }));
vi.mock("@/app/lib/hosting/website-account-status", () => ({ getWebsiteAccountStatus: mocks.account, prepareWebsiteAccountStatusRequest: mocks.prepareAccount }));
vi.mock("@/app/lib/hosting/public-servers", () => ({ listPublicServers: mocks.publicList }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerViewer: async (options?: { onReadOnlySession?: (token: string) => unknown }) => {
    const client = await mocks.auth();
    const { data: { session } } = await client.auth.getSession();
    const read = session ? options?.onReadOnlySession?.(session.access_token) : undefined;
    const { data: { user } } = await client.auth.getUser();
    return { client, user, read, accessToken: user && session?.user.id === user.id ? session.access_token : null };
} }));
vi.mock("@/app/lib/hosting/my-servers-server", () => ({ listAllMyServers: mocks.list, getServerOnboarding: mocks.onboarding }));
vi.mock("@/app/components/layout/Navbar", () => ({ Navbar: (props: unknown) => { mocks.navbar(props); return <nav>Navigation</nav>; } }));
vi.mock("@/app/components/servers/ServerOnboarding", () => ({ ServerOnboarding: ({ userId, summary }: { userId: string; summary: unknown }) => <div data-user={userId}>{summary ? "Trusted onboarding snapshot" : "Unavailable snapshot"}</div>, GamePasswordNotice: () => <p>Discord password controls</p> }));
vi.mock("@/app/components/servers/AllServersDirectory", () => ({ AllServersDirectory: (props: unknown) => { mocks.directory(props); return <div>Public directory</div>; } }));
vi.mock("@/app/components/servers/PublicDirectoryRefresh", () => ({ PublicDirectoryRefresh: () => null }));
import ServersPage, { generateMetadata } from "./page";
import ServersLoading from "./loading";
import { localeDefinitions } from "@/app/lib/localization/registry";
import servers from "@/app/lib/localization/dictionaries/en/servers.json";
import type { Dictionary } from "@/app/lib/localization/types";

const pageToken = "test-page-owner-access-token";

/** Collects the completed streamed page for existing content regressions. */
async function renderPage() {
    const stream = await renderToReadableStream(await ServersPage());
    await stream.allReady;
    return new Response(stream).text();
}
beforeEach(() => {
    vi.resetAllMocks();
    mocks.account.mockResolvedValue(null);
    mocks.prepareAccount.mockImplementation(async (token: string) => (viewer: { id: string }) => mocks.account(viewer.id, token));
    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "44444444-4444-4444-8444-444444444444", identities: [{ provider: "discord", identity_data: { sub: "123456789012345678" } }] } } }), getSession: async () => ({ data: { session: { access_token: pageToken, user: { id: "44444444-4444-4444-8444-444444444444" } } } }) } });
    mocks.list.mockResolvedValue([{ serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: "stopped", observedGameState: "stopped", accessRole: "owner" }]);
    mocks.onboarding.mockResolvedValue(onboardingSummary());
    mocks.publicList.mockResolvedValue([]);
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it.each([
    ["control_plane_unavailable", "Temporarily down for maintenance. Please check back in a few minutes.", "Managed servers could not be loaded right now."],
    ["control_plane_failure", "Managed servers could not be loaded right now.", "Temporarily down for maintenance. Please check back in a few minutes."],
])("renders the signed-in directory copy for %s from the owner adapter", async (code, expected, other) => {
    vi.stubEnv("CONTROL_PLANE_ORIGIN", "https://control-plane.example.test");
    const { listAllMyServers } = await vi.importActual<typeof import("@/app/lib/hosting/my-servers-server")>("@/app/lib/hosting/my-servers-server");
    mocks.list.mockImplementationOnce(listAllMyServers);
    const fetchOwner = vi.fn<typeof fetch>(async (url, init) => {
        expect(url).toBe("https://control-plane.example.test/v1/user/control-plane");
        const { requestId } = JSON.parse(String(init?.body));
        expect(init).toMatchObject({
            method: "POST", credentials: "omit", cache: "no-store", redirect: "manual",
            headers: { authorization: `Bearer ${pageToken}`, "content-type": "application/json",
                accept: "application/json", "x-request-id": requestId },
        });
        expect(JSON.parse(String(init?.body))).toEqual({ version: 1, requestId, operation: "my-servers", input: { cursor: null, limit: 100 } });
        return Response.json({ version: 1, requestId, ok: false, error: { code, message: "Internal adapter message", retryable: false } }, { status: 409 });
    });
    vi.stubGlobal("fetch", fetchOwner);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
        const html = await renderPage();
        expect(fetchOwner).toHaveBeenCalledOnce();
        expect(html).toContain(expected);
        expect(html).not.toContain(other);
        expect(html).not.toContain("Internal adapter message");
        expect(html).not.toContain(code);
    } finally { log.mockRestore(); }
});

// Removed catalog settings must not resurrect an external server alongside authenticated inventory.
it("real servers page uses only managed inventory and ignores retired external configuration", async () => {
    vi.stubEnv("CONSOLE_SERVER_CATALOG", JSON.stringify([{ id: "legacy-server", name: "Legacy external campaign", address: "203.0.113.10", nodeId: "legacy-node", provider: "External VPS" }]));
    vi.stubEnv("CONSOLE_GATEWAY_URL", "wss://legacy.example.test/v1/browser");
    const html = await renderPage();
    expect(html).not.toContain("Legacy external campaign");
    expect(html).not.toContain("/servers/legacy-server");
    expect(html).toContain("Trusted onboarding snapshot"); expect(html).toContain('data-user="44444444-4444-4444-8444-444444444444"');
    expect(html).toContain("Assigned campaign"); expect(html).toContain("Public directory");
    expect(html).toContain(`/servers/${ONBOARDING_TEST_ID}`); expect(html).toContain("Offline");
    expect(mocks.onboarding).toHaveBeenCalledWith(pageToken); expect(mocks.list).toHaveBeenCalledWith(pageToken, expect.any(AbortSignal));
});
it("shares the verified viewer and client within one render, then reads the next session afresh", async () => {
    await renderPage();
    const first = await mocks.navbar.mock.calls[0][0].viewer;
    expect(mocks.auth).toHaveBeenCalledTimes(1);
    expect(mocks.account).toHaveBeenCalledWith(first.user.id, pageToken);
    expect(Object.keys(first)).toEqual(["user"]);

    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } });
    const html = await renderPage();
    const second = await mocks.navbar.mock.calls[1][0].viewer;
    expect(mocks.auth).toHaveBeenCalledTimes(2);
    expect(second.user).toBeNull();
    expect(Object.keys(second)).toEqual(["user"]);
    expect(mocks.account).toHaveBeenCalledTimes(1);
    expect(html).toContain("Sign in to view");
    expect(html).not.toContain("Assigned campaign");
});
it("public directory failure does not hide private inventory or fall back to placeholder listings", async () => {
    mocks.publicList.mockRejectedValue(new Error("public endpoint unavailable"));
    const html = await renderPage();
    expect(html).toContain("Directory unavailable");
    expect(html).not.toContain("Public directory</div>");
    expect(html).toContain("Assigned campaign");
    expect(html).toContain("Trusted onboarding snapshot");
});
it("takes the directory render clock after public inventory finishes loading", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const inventory = Promise.withResolvers<unknown[]>();
    mocks.publicList.mockReturnValue(inventory.promise);
    try {
        const page = await ServersPage();
        expect(mocks.publicList).toHaveBeenCalledOnce();
        clock.mockReturnValue(2_000);
        inventory.resolve([]);
        const stream = await renderToReadableStream(page);
        await new Response(stream).text();
        expect(mocks.directory).toHaveBeenCalledWith(expect.objectContaining({ renderedAt: 2_000 }));
    } finally {
        inventory.resolve([]);
        clock.mockRestore();
    }
});
it("public directory maps runtime metadata and its totals omit offline servers", async () => {
    const publicServer = (serverId: string, observedGameState: string | null) => ({ serverId, displayName: `Campaign ${serverId}`, friendlyRegion: "Europe", observedGameState, connectionIp: "203.0.113.4", gamePorts: [4200] });
    mocks.publicList.mockResolvedValue([
        { ...publicServer("running", "running"), playerCount: 0, releaseChannel: "stable", passwordProtected: false },
        { ...publicServer("active", "running"), playerCount: 7, releaseChannel: "nightly", passwordProtected: true },
        { ...publicServer("stale", "running"), playerCount: null, releaseChannel: "nightly", passwordProtected: true },
        publicServer("stopped", "stopped"), publicServer("failed", "failed"), publicServer("unknown", null),
    ]);
    const html = await renderPage();
    expect(mocks.directory.mock.calls[0][0].servers).toMatchObject([
        { id: "running", status: "Online", players: 0, releaseChannel: "stable", passwordProtected: false },
        { id: "active", status: "Online", players: 7, releaseChannel: "nightly", passwordProtected: true },
        { id: "stale", status: "Online", players: null, releaseChannel: "nightly", passwordProtected: true },
        { id: "unknown", status: "Unknown", players: null, releaseChannel: undefined, passwordProtected: undefined },
    ]);
    expect(html).toContain("4 servers in the directory");
});
it("summary failure remains unavailable rather than false eligibility or false full regions", async () => {
    mocks.onboarding.mockRejectedValue(new Error("edge not deployed"));
    const html = await renderPage(); expect(html).toContain("Unavailable snapshot"); expect(html).toContain("Assigned campaign");
});
it.each(["starting", "provisioning", "unknown", "stopped", "running"])("inventory, not creation receipt, supplies current %s state", async (state) => {
    mocks.list.mockResolvedValue([{ serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: state, observedGameState: state === "running" ? "running" : state === "stopped" ? "stopped" : "unknown", accessRole: "owner" }]);
    const html = await renderPage();
    expect(html).toContain(state === "running" ? "Online" : state === "stopped" ? "Offline" : "Unknown");
});
it("signed-out page never requests private onboarding or inventory", async () => {
    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } });
    const html = await renderPage(); expect(html).toContain("Sign in to view"); expect(mocks.onboarding).not.toHaveBeenCalled(); expect(mocks.list).not.toHaveBeenCalled();
});

it("website-only accounts fetch allocations and keep existing inventory accessible", async () => {
    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "44444444-4444-4444-8444-444444444444", identities: [] } } }), getSession: async () => ({ data: { session: { access_token: pageToken, user: { id: "44444444-4444-4444-8444-444444444444" } } } }) } });
    const html = await renderPage();
    expect(mocks.onboarding).toHaveBeenCalled(); expect(mocks.list).toHaveBeenCalled(); expect(html).toContain("Assigned campaign");
    expect(html).toContain("Owned servers"); expect(html).toContain("Associated servers");
});

it.each(["managed", "public"])("streams %s inventory without waiting for the other section", async (first) => {
    const managed = Promise.withResolvers<unknown[]>();
    const publicServers = Promise.withResolvers<unknown[]>();
    mocks.list.mockReturnValue(managed.promise);
    mocks.publicList.mockReturnValue(publicServers.promise);
    const stream = await renderToReadableStream(await ServersPage());
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
        let shell = "";
        while (!shell.includes("</main>")) {
            const next = await reader.read();
            if (next.done) break;
            shell += decoder.decode(next.value, { stream: true });
        }
        expect(shell).toContain("My Servers");
        expect(shell).toContain("Public Servers");
        expect(shell).toContain("Loading your servers…");
        expect(shell).toContain("Loading public servers…");
        expect(shell).not.toContain("Assigned campaign");
        expect(shell).not.toContain("Public directory</div>");
        if (first === "managed") managed.resolve([{ serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: "stopped", observedGameState: "stopped", accessRole: "owner" }]);
        else publicServers.resolve([]);
        let chunk = "";
        const expected = first === "managed" ? "Assigned campaign" : "Public directory</div>";
        while (!chunk.includes(expected)) {
            const next = await reader.read();
            if (next.done) break;
            chunk += decoder.decode(next.value, { stream: true });
        }
        expect(chunk).toContain(expected);
        expect(chunk).not.toContain(first === "managed" ? "Public directory</div>" : "Assigned campaign");
        expect(mocks.list).toHaveBeenCalledTimes(1);
        expect(mocks.publicList).toHaveBeenCalledTimes(1);
    } finally {
        managed.resolve([]);
        publicServers.resolve([]);
        await stream.allReady;
        reader.releaseLock();
    }
});


it.each(["auth", "account", "onboarding"] as const)("streams the public directory while %s is pending", async (dependency) => {
    const pending = Promise.withResolvers<unknown>();
    // Hold a real dependency indefinitely: the public section must arrive without it.
    mocks[dependency].mockReturnValueOnce(pending.promise);
    const stream = await renderToReadableStream(await ServersPage());
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let html = "";
    // Collects streamed content until the requested independent section is present.
    async function readUntil(text: string) {
        while (!html.includes(text)) {
            const next = await reader.read();
            if (next.done) break;
            html += decoder.decode(next.value, { stream: true });
        }
        expect(html).toContain(text);
    }
    try {
        await readUntil("Public directory</div>");
        expect(html).toContain("My Servers");
        if (dependency === "auth") {
            expect(mocks.list).not.toHaveBeenCalled();
            expect(mocks.account).not.toHaveBeenCalled();
            expect(mocks.onboarding).not.toHaveBeenCalled();
        } else {
            await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledExactlyOnceWith(pageToken, expect.any(AbortSignal)));
            await readUntil("Assigned campaign");
            expect(html).not.toContain("Trusted onboarding snapshot");
            if (dependency === "account") expect(mocks.onboarding).not.toHaveBeenCalled();
        }
        expect(mocks.publicList).toHaveBeenCalledTimes(1);
    } finally {
        // Exercise the existing failure fallbacks after proving independence.
        pending.reject(new Error("Dependency unavailable"));
        await stream.allReady;
        reader.releaseLock();
    }
});

it("discards the independently authorized read if the fresh viewer differs from the session", async () => {
    mocks.auth.mockResolvedValue({ auth: {
        getUser: async () => ({ data: { user: { id: "44444444-4444-4444-8444-444444444444" } } }),
        getSession: async () => ({ data: { session: { access_token: "other-user-token", user: { id: ONBOARDING_TEST_ID } } } }),
    } });
    const html = await renderPage();
    expect(html).toContain("Your authenticated server session is unavailable");
    expect(html).toContain("Public directory");
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith("other-user-token", expect.any(AbortSignal));
    expect(mocks.list.mock.calls[0][1].aborted).toBe(true);
    expect(html).not.toContain("Assigned campaign");
    expect(mocks.account).not.toHaveBeenCalled();
    expect(mocks.onboarding).not.toHaveBeenCalled();
});

it("starts owner inventory during viewer verification but streams it only after matching verification", async () => {
    const client = await mocks.auth();
    const verified = await client.auth.getUser();
    const gate = Promise.withResolvers<typeof verified>();
    client.auth.getUser = () => gate.promise;
    const stream = await renderToReadableStream(ServersPage());
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let html = "";
    try {
        while (!html.includes("Public directory</div>")) {
            const chunk = await reader.read();
            if (chunk.done) break;
            html += decoder.decode(chunk.value, { stream: true });
        }
        expect(html).toContain("Public directory</div>");
        expect(mocks.list).toHaveBeenCalledExactlyOnceWith(pageToken, expect.any(AbortSignal));
        expect(mocks.prepareAccount).toHaveBeenCalledExactlyOnceWith(pageToken);
        expect(html).not.toContain("Assigned campaign");
        expect(mocks.account).not.toHaveBeenCalled();
        expect(mocks.onboarding).not.toHaveBeenCalled();
        gate.resolve(verified);
        while (!html.includes("Assigned campaign")) {
            const chunk = await reader.read();
            if (chunk.done) break;
            html += decoder.decode(chunk.value, { stream: true });
        }
        expect(html).toContain("Assigned campaign");
        expect(mocks.list).toHaveBeenCalledTimes(1);
    } finally {
        gate.resolve(verified);
        await stream.allReady;
        reader.releaseLock();
    }
});

it.each(["revoked", "unavailable"])("cancels an early private read when viewer verification is %s", async (failure) => {
    const client = await mocks.auth();
    client.auth.getUser = async () => {
        if (failure === "unavailable") throw new Error("Viewer unavailable");
        return { data: { user: null } };
    };
    mocks.list.mockImplementation((_token: string, signal: AbortSignal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Cancelled read")), { once: true });
    }));
    const html = await renderPage();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.list.mock.calls[0][1].aborted).toBe(true);
    expect(html).not.toContain("Assigned campaign");
    expect(html).toContain("Sign in to view");
    expect(mocks.account).not.toHaveBeenCalled();
    expect(mocks.onboarding).not.toHaveBeenCalled();
});

it("delivers only directory and shared server namespaces and resolves metadata/loading from message data", async () => {
    const original = localeDefinitions.en.dictionaries.servers;
    const translated: Dictionary = { ...servers, "metadata.title": "Directory metadata", "metadata.description": "Directory description", "page.heading": "Localized directory", "loading.label": "Localized pending label", "loading.status": "Localized pending status" };
    localeDefinitions.en.dictionaries.servers = async () => ({ default: translated });
    try {
        const page = await ServersPage();
        expect(Object.keys(page.props.messages)).toEqual(["servers", "server-common"]);
        expect(page.props.locale).toBe("en");
        expect(await generateMetadata()).toEqual({ title: "Directory metadata", description: "Directory description", alternates: { canonical: "/servers" } });
        const stream = await renderToReadableStream(page);
        await stream.allReady;
        expect(await new Response(stream).text()).toContain("Localized directory");
        const loading = await ServersLoading();
        expect(loading.props["aria-label"]).toBe("Localized pending label");
        const pendingStream = await renderToReadableStream(loading);
        await pendingStream.allReady;
        expect(await new Response(pendingStream).text()).toContain("Localized pending status");
    } finally { localeDefinitions.en.dictionaries.servers = original; }
});

it("localizes whole inventory totals and isolated errors without translating server names", async () => {
    const original = localeDefinitions.en.dictionaries.servers;
    localeDefinitions.en.dictionaries.servers = async () => ({ default: {
        ...servers,
        "page.associatedCount": { one: "One account entry: {countLabel}", other: "Account entries: {countLabel}" },
        "page.error.publicUnavailable": "Localized public failure",
    } });
    mocks.publicList.mockRejectedValue(new Error("offline"));
    mocks.list.mockResolvedValue([
        { serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: "stopped", observedGameState: "stopped", accessRole: "owner" },
        { serverId: "55555555-5555-4555-8555-555555555555", displayName: "Second campaign", operationState: "stopped", observedGameState: "stopped", accessRole: "manager" },
    ]);
    try {
        const html = await renderPage();
        expect(html).toContain("Account entries: 2");
        expect(html).toContain("Localized public failure");
        expect(html).toContain("Assigned campaign");
        expect(html).toContain("Second campaign");
        expect(mocks.list).toHaveBeenCalledWith(pageToken, expect.any(AbortSignal));
    } finally { localeDefinitions.en.dictionaries.servers = original; }
});

it("signed-out directory retains sleepers and running rows but hides stopped and failed rows", async () => {
    mocks.auth.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } });
    mocks.publicList.mockResolvedValue(["asleep", "starting", "running", "stopped", "failed"].map(observedGameState => ({
        serverId: observedGameState, displayName: observedGameState, observedGameState, connectionIp: "203.0.113.4", gamePorts: [4200],
    })));
    await renderPage();
    expect(mocks.directory.mock.calls.at(-1)?.[0].servers.map((server: { status: string }) => server.status)).toEqual(["Asleep", "Starting", "Online"]);
    expect(mocks.list).not.toHaveBeenCalled();
});

it.each([
    { desiredState: "running", subscriptionHold: null, label: "Asleep" },
    { desiredState: "stopped", subscriptionHold: null, label: "Offline" },
    { desiredState: "running", subscriptionHold: { state: "held" }, label: "Offline" },
    { desiredState: undefined, subscriptionHold: null, label: "Offline" },
])("My Servers distinguishes sleep from holds: $label $desiredState", async ({ desiredState, subscriptionHold, label }) => {
    mocks.list.mockResolvedValue([{ serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: "suspended",
        observedGameState: "stopped", accessRole: "owner", runtimeInsight: { desiredState, failureCode: null, observedAt: new Date().toISOString() }, subscriptionHold }]);
    const html = await renderPage();
    expect(html).toContain(label);
    expect(html.includes("Your first join wakes it")).toBe(label === "Asleep");
});

it.each([
    { state: "starting", failureCode: null, age: 0, label: "Starting / waking" },
    { state: "stopped", failureCode: "operation_failed", age: 0, label: "Offline" },
    { state: "stopped", failureCode: null, age: 600_001, label: "Offline" },
])("My Servers shows $label during wake or unavailable sleep", async ({ state, failureCode, age, label }) => {
    mocks.list.mockResolvedValue([{ serverId: ONBOARDING_TEST_ID, displayName: "Assigned campaign", operationState: "suspended",
        observedGameState: state, accessRole: "owner", runtimeInsight: { desiredState: "running", failureCode,
            observedAt: new Date(Date.now() - age).toISOString(), allowedActions: state === "starting" ? ["stop"] : [] }, subscriptionHold: null }]);
    const html = await renderPage();
    expect(html).toContain(label);
    expect(html).not.toContain("Your first join wakes it");
});
