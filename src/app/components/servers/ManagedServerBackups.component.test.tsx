import { createTranslator } from "@/app/lib/localization/translator";
import { TestLocalization, serverTestMessages } from "@/app/components/servers/ManagedServerLocalization.test-utils";
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManagedServerBackups, type ManagedServerAutosaves } from "@/app/components/servers/ManagedServerBackups";
import { ManagedServerPollingProvider } from "@/app/components/servers/ManagedServerPollingProvider";
import { managedServerBackupIntentKey } from "@/app/servers/managed-server-backup-intent";
import { manageServerBackup } from "@/app/servers/managed-server-backup-actions";
import * as backupActions from "@/app/servers/managed-server-backup-actions";
import { MyServersApiError, readMyServersResponse } from "@/app/lib/hosting/my-servers";
import type { MyServerBackupStatus, MyServerBackupSummary, MyServerSummary } from "@/app/lib/control-plane/types";

const { request, authenticate, router, revalidatePath } = vi.hoisted(() => ({
    request: vi.fn(),
    authenticate: vi.fn(),
    router: { refresh: vi.fn() },
    revalidatePath: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: authenticate }));
vi.mock("@/app/lib/hosting/my-servers", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/app/lib/hosting/my-servers")>(),
    requestMyServerBackupOperation: request,
}));

const server: MyServerSummary = {
    serverId: "22222222-2222-4222-8222-222222222222",
    displayName: "Campaign",
    friendlyRegion: "Europe",
    operationState: "running",
    observedGameState: "running",
    releaseChannel: "stable",
    updatedAt: "2026-09-02T14:45:07.479Z",
    accessRole: "manager",
};
const backup: MyServerBackupSummary = {
    backupId: "33333333-3333-4333-8333-333333333333",
    backupType: "manual",
    byteSize: 1024,
    createdAt: "2026-09-01T14:45:07.479Z",
    retentionExpiresAt: "2026-09-30T14:45:07.479Z",
    restoreState: "available",
    restoredAt: null,
    canRestore: true,
};
const activeStatus: MyServerBackupStatus = {
    serverId: server.serverId,
    updatedAt: server.updatedAt,
    operationState: "maintenance",
    observedGameState: "stopped",
    job: {
        jobId: "44444444-4444-4444-8444-444444444444",
        action: "restore",
        state: "running",
        progress: "Verifying restored save",
        createdAt: server.updatedAt,
        updatedAt: server.updatedAt,
    },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T15:00:00.000Z"));
    vi.resetAllMocks();
    window.sessionStorage.clear();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    authenticate.mockResolvedValue({ auth: {
        getUser: async () => ({ data: { user: { id: "user" } } }),
        getSession: async () => ({ data: { session: { access_token: "test-only" } } }),
    } });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

async function render(
    status: MyServerBackupStatus | null = null,
    backups: MyServerBackupSummary[] = [backup],
    currentServer = server,
    userId = "user",
    loadError?: string,
) {
    await act(async () => root.render(
        <TestLocalization>{<ManagedServerPollingProvider>
            <ManagedServerBackups userId={userId} server={currentServer} backups={backups} status={status} loadError={loadError} />
        </ManagedServerPollingProvider>} </TestLocalization>,
    ));
    await advance(0);
}

async function advance(milliseconds: number) {
    await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
}

function button(label: string) {
    const target = Array.from(container.querySelectorAll("button"))
        .find((candidate) => candidate.textContent === label);
    expect(target, `button: ${label}`).toBeDefined();
    return target!;
}

async function click(label: string) {
    const target = button(label);
    expect(target.disabled).toBe(false);
    await act(async () => target.click());
    await advance(0);
}

it.each(["refused", "unknown", "success"])("renders the CP #611 backup envelope for %s with zero browser console errors", async outcome => {
    // CP 97cc88e9: hosting-api/owner-files.test.ts:80-89 asserts the held create-backup envelope.
    const requestId = "44444444-4444-4444-8444-444444444444";
    request.mockImplementationOnce(async () => readMyServersResponse(outcome === "unknown"
        ? new Response("Gateway timeout", { status: 504 })
        : Response.json(outcome === "refused"
            ? { version: 1, requestId, ok: false, error: { code: "server_suspended", message: "The server is suspended.", retryable: false } }
            : { version: 1, requestId, ok: true, result: { outcome: "enqueued", action: "backup", jobId: activeStatus.job!.jobId } },
        { status: outcome === "refused" ? 409 : 200 }), requestId));
    const result = await manageServerBackup({ serverId: server.serverId, expectedUpdatedAt: server.updatedAt, requestId, action: "create-backup" }, "user");
    expect(request).toHaveBeenCalledOnce();
    // Server-action logging is server output; capture browser rendering after that boundary.
    vi.mocked(console.error).mockClear();
    vi.spyOn(backupActions, "manageServerBackup").mockResolvedValueOnce(result);
    await render(); await click("Create backup");
    if (outcome === "refused") {
        expect(container.textContent).toContain("This server is suspended. The request was refused and no change was made.");
        expect(container.textContent).not.toContain("Retry pending request");
        expect(sessionStorage.getItem(managedServerBackupIntentKey("user", server.serverId))).toBeNull();
    } else if (outcome === "unknown") {
        expect(container.textContent).toContain("The submission outcome could not be confirmed");
        expect(sessionStorage.getItem(managedServerBackupIntentKey("user", server.serverId))).not.toBeNull();
    } else {
        expect(container.textContent).toContain("Backup request accepted");
        expect(sessionStorage.getItem(managedServerBackupIntentKey("user", server.serverId))).toBeNull();
    }
    expect(console.error).not.toHaveBeenCalled();
});

describe("ManagedServerBackups action reconciliation", () => {
    it.each([
        "auth-outage", "signed-out", "missing-token", "busy", "rate_limited",
        "unauthenticated", "identity_unavailable", "access_denied", "server_not_found", "request_conflict",
    ])("retains the exact lost restore through %s and successful replay", async (rejection) => {
        // Exercise the real server action, not a fabricated retrySameRequest result.
        request.mockRejectedValueOnce(new Error("Accepted response was lost"));
        await render();
        await click("Restore save");
        const original = request.mock.calls[0];
        expect(original[1]).toEqual({
            serverId: server.serverId,
            backupId: backup.backupId,
            action: "restore-backup",
            expectedUpdatedAt: server.updatedAt,
        });
        expect(original[2]).toMatch(/^[0-9a-f-]{36}$/u);

        // Refresh has a different timestamp and no longer contains the original backup.
        await render(null, [], { ...server, updatedAt: "2026-09-02T16:00:00.000Z" });
        if (rejection === "auth-outage") {
            authenticate.mockRejectedValueOnce(new Error("Authentication unavailable"));
        } else if (rejection === "signed-out" || rejection === "missing-token") {
            authenticate.mockResolvedValueOnce({ auth: {
                getUser: async () => ({ data: { user: rejection === "signed-out" ? null : { id: "user" } } }),
                getSession: async () => ({ data: { session: null } }),
            } });
        } else {
            request.mockRejectedValueOnce(new MyServersApiError(rejection, "Rejected before replay"));
        }
        await click("Retry pending request");
        expect(container.textContent).toContain("We're confirming your restore request.");
        expect(button("Create backup").disabled).toBe(true);

        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "restore" });
        await click("Retry pending request");
        for (const call of request.mock.calls) expect(call).toEqual(original);
        const rejectedBeforeApi = ["auth-outage", "signed-out", "missing-token"].includes(rejection);
        expect(request).toHaveBeenCalledTimes(rejectedBeforeApi ? 2 : 3);
        expect(container.textContent).toContain("That restore request was already accepted.");
        expect(container.textContent).not.toContain("Retry pending request");
    });

    it("clears an intent on a post-replay state rejection", async () => {
        request.mockRejectedValueOnce(new MyServersApiError("backup_build_mismatch", "Incompatible"));
        await render();
        await click("Restore save");
        expect(container.textContent).not.toContain("Retry pending request");
        expect(button("Create backup").disabled).toBe(false);
        expect(container.textContent).toContain("currently installed game and mod version");
    });

    it("retains an uncertain create request through capacity rejection and replay", async () => {
        request.mockRejectedValueOnce(new Error("Accepted response was lost"));
        await render();
        await click("Create backup");
        const original = request.mock.calls[0];
        expect(original[1]).toEqual({ serverId: server.serverId, action: "create-backup", expectedUpdatedAt: server.updatedAt });
        request.mockRejectedValueOnce(new MyServersApiError("busy", "Busy"));
        await click("Retry pending request");
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "backup" });
        await click("Retry pending request");
        expect(request).toHaveBeenCalledTimes(3);
        for (const call of request.mock.calls) expect(call).toEqual(original);
        expect(container.textContent).toContain("That backup request was already accepted.");
        expect(container.textContent).not.toContain("Retry pending request");
    });
});

describe("ManagedServerBackups bounded polling", () => {
    it.each(["backup", "restore"] as const)("resumes a %s job after the deadline and observes completion", async (action) => {
        const status = { ...activeStatus, job: { ...activeStatus.job!, action } };
        await render(status);
        expect(router.refresh).toHaveBeenCalledTimes(1);
        expect(button("Create backup").disabled).toBe(true);
        // Past any bounded polling window, whatever its backoff schedule.
        await advance(16 * 60_000);
        expect(container.textContent).toContain("Automatic status updates have paused");
        const refreshesAtDeadline = router.refresh.mock.calls.length;
        await advance(120_000);
        expect(router.refresh).toHaveBeenCalledTimes(refreshesAtDeadline);

        await click("Refresh status and resume updates");
        expect(router.refresh).toHaveBeenCalledTimes(refreshesAtDeadline + 1);
        expect(container.textContent).not.toContain("Automatic status updates have paused");
        await advance(30_000);
        expect(router.refresh.mock.calls.length).toBeGreaterThan(refreshesAtDeadline + 1);
        await render({ ...status, operationState: "running", observedGameState: "running",
            updatedAt: "2026-09-02T16:00:00.000Z", job: { ...status.job, state: "succeeded" } });
        expect(container.textContent).toContain(action === "backup" ? "Backup completed." : "Save restore completed.");
        expect(button("Create backup").disabled).toBe(false);
        expect(button("Restore save").disabled).toBe(false);
        const refreshesAtCompletion = router.refresh.mock.calls.length;
        await advance(65_000);
        expect(router.refresh).toHaveBeenCalledTimes(refreshesAtCompletion);
        expect(container.textContent).not.toContain("Automatic status updates have paused");
    });
});

it.each(["available", "restored", "failed"])("does not misdescribe an expired %s row as a build mismatch", async (restoreState) => {
    await render(null, [{ ...backup, restoreState, canRestore: false,
        retentionExpiresAt: "2026-09-02T14:00:00.000Z", restoreUnavailableReason: "expired" }]);
    await click("Show 1 expired backup");
    expect(button("Restore save").disabled).toBe(true);
    expect(button("Restore save").title).toBe("This backup has expired and can no longer be restored.");
    expect(container.textContent).toContain("This backup has expired and can no longer be restored.");
    expect(container.textContent).not.toContain("requires a backup from the currently installed");
});

it.each(["support", "admin"] as const)("does not expose backup mutations to %s access", async (accessRole) => {
    await render(null, [backup], { ...server, accessRole });
    expect(container.textContent).toContain("Read-only access");
    expect(container.textContent).not.toContain("Restore save");
    expect(container.textContent).not.toContain("Create backup");
});

const intentKey = managedServerBackupIntentKey("user", server.serverId);

describe("ManagedServerBackups session recovery", () => {
    it.each(["redirect to the directory", "inventory loss within the workspace"])("replays the exact lost restore after polling causes a %s and recovery", async (removal) => {
        request.mockImplementationOnce(async () => {
            // Storage must be durable before the first request can be accepted.
            expect(JSON.parse(window.sessionStorage.getItem(intentKey)!)).toMatchObject({
                serverId: server.serverId, backupId: backup.backupId,
                action: "restore-backup", expectedUpdatedAt: server.updatedAt,
            });
            throw new Error("Accepted response lost");
        });
        await render();
        router.refresh.mockImplementationOnce(() => root.render(
            <TestLocalization>{removal === "redirect to the directory"
                ? <p>Server directory after inventory failure</p>
                : <ManagedServerPollingProvider><p>Workspace without managed inventory</p></ManagedServerPollingProvider>} </TestLocalization>,
        ));
        await click("Restore save");
        const original = request.mock.calls[0];
        expect(container.textContent).not.toContain("Retry pending request");
        expect(window.sessionStorage.getItem(intentKey)).not.toBeNull();

        // Destroy the entire React root too: only session storage survives recovery.
        await act(async () => root.unmount());
        root = createRoot(container);
        await render(null, [], { ...server, updatedAt: "2026-09-02T16:00:00.000Z" });
        expect(button("Create backup").disabled).toBe(true);
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "restore" });
        await click("Retry pending request");
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[1]).toEqual(original);
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();
        expect(container.textContent).toContain("That restore request was already accepted.");
    });

    it("gates mutations before rehydration", async () => {
        await act(async () => root.render(
            <TestLocalization>{<ManagedServerPollingProvider>
                <ManagedServerBackups userId="user" server={server} backups={[backup]} status={null} />
            </ManagedServerPollingProvider>} </TestLocalization>,
        ));
        expect(button("Create backup").disabled).toBe(true);
        expect(button("Restore save").disabled).toBe(true);
        await advance(0);
        expect(button("Create backup").disabled).toBe(false);
    });

    it.each(["account", "server"])("isolates retained intents on a same-mount %s change", async (scope) => {
        request.mockRejectedValueOnce(new Error("Accepted response lost"));
        await render();
        await click("Restore save");
        const original = request.mock.calls[0];
        // Past any bounded polling window, so only the retained intent can block mutations.
        await advance(16 * 60_000);
        await render(null, [backup], scope === "server"
            ? { ...server, serverId: "55555555-5555-4555-8555-555555555555" } : server,
        scope === "account" ? "another-user" : "user");
        expect(container.textContent).not.toContain("Retry pending request");
        expect(button("Restore save").disabled).toBe(false);
        expect(window.sessionStorage.getItem(intentKey)).not.toBeNull();
        await render();
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "restore" });
        await click("Retry pending request");
        expect(request.mock.calls[1]).toEqual(original);
    });

    it.each(["support", "admin", "load-error"])("does not use cached intent as authority during %s", async (access) => {
        request.mockRejectedValueOnce(new Error("Accepted response lost"));
        await render();
        await click("Restore save");
        await act(async () => root.render(<TestLocalization>{null} </TestLocalization>));
        await render(null, [backup], access === "load-error" ? server : { ...server, accessRole: access as "support" | "admin" },
            "user", access === "load-error" ? "Backup access unavailable" : undefined);
        expect(button("Retry pending request").disabled).toBe(true);
        expect(request).toHaveBeenCalledTimes(1);
        expect(window.sessionStorage.getItem(intentKey)).not.toBeNull();
    });

    it.each(["getItem", "setItem", "removeItem"] as const)("fails closed when storage %s throws", async (method) => {
        const storageFailure = () => { throw new DOMException("Storage unavailable"); };
        if (method === "getItem") vi.spyOn(Storage.prototype, method).mockImplementation(storageFailure);
        await render();
        if (method !== "getItem") {
            vi.spyOn(Storage.prototype, method).mockImplementation(storageFailure);
            request.mockResolvedValueOnce({ outcome: "accepted", jobId: activeStatus.job!.jobId, action: "restore" });
            await click("Restore save");
        }
        expect(container.textContent).toContain("recovery storage is unavailable or invalid");
        expect(button("Create backup").disabled).toBe(true);
        expect(button("Restore save").disabled).toBe(true);
        expect(request).toHaveBeenCalledTimes(method === "removeItem" ? 1 : 0);
        if (method === "removeItem") {
            expect(window.sessionStorage.getItem(intentKey)).not.toBeNull();
            expect(button("Retry pending request").disabled).toBe(true);
        }
    });

    it("retains a rehydrated intent through an intermediate access rejection", async () => {
        request.mockRejectedValueOnce(new Error("Accepted response lost"));
        await render();
        await click("Restore save");
        const stored = window.sessionStorage.getItem(intentKey);
        await act(async () => root.render(<TestLocalization>{null} </TestLocalization>));
        await render();
        request.mockRejectedValueOnce(new MyServersApiError("access_denied", "Access removed"));
        await click("Retry pending request");
        expect(window.sessionStorage.getItem(intentKey)).toBe(stored);
        expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
    });

    it("clears session storage only after a definite rejection", async () => {
        request.mockRejectedValueOnce(new MyServersApiError("backup_build_mismatch", "Incompatible"));
        await render();
        await click("Restore save");
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();
        await act(async () => root.render(<TestLocalization>{null} </TestLocalization>));
        await render();
        expect(container.textContent).not.toContain("Retry pending request");
        expect(button("Restore save").disabled).toBe(false);
    });

    it("fails closed without deleting malformed stored data", async () => {
        window.sessionStorage.setItem(intentKey, '{"action":"restore-backup"}');
        await render();
        expect(container.textContent).toContain("recovery storage is unavailable or invalid");
        expect(button("Restore save").disabled).toBe(true);
        expect(request).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(intentKey)).toBe('{"action":"restore-backup"}');
    });
});

describe("ManagedServerBackups stale authenticated page recovery", () => {
    it("retains A's restore through B authentication on unchanged A props, conflict, and A recovery", async () => {
        request.mockRejectedValueOnce(new Error("Accepted response lost"));
        await render(); // Page remains authenticated as A (user) throughout the cookie change.
        await click("Restore save");
        const original = request.mock.calls[0];
        const stored = window.sessionStorage.getItem(intentKey);
        expect(JSON.parse(stored!)).toEqual({ ...original[1], requestId: original[2] });

        // Another tab changed the cookie to B; neither props nor the component key changed.
        authenticate.mockResolvedValueOnce({ auth: {
            getUser: async () => ({ data: { user: { id: "user-b" } } }),
            getSession: async () => ({ data: { session: { access_token: "test-only-b" } } }),
        } });
        await click("Retry pending request");
        expect(request).toHaveBeenCalledTimes(1); // B is never dispatched as A's authority.
        expect(container.textContent).toContain("Your signed-in account changed");
        expect(window.sessionStorage.getItem(intentKey)).toBe(stored);
        expect(button("Create backup").disabled).toBe(true);

        // Even if the backend reports an actor/input conflict (including an auth race),
        // that does not resolve A's previously accepted request.
        authenticate.mockResolvedValueOnce({ auth: {
            getUser: async () => ({ data: { user: { id: "user" } } }),
            getSession: async () => ({ data: { session: { access_token: "test-only-b" } } }),
        } });
        request.mockRejectedValueOnce(new MyServersApiError("request_conflict", "Actor conflict"));
        await click("Retry pending request");
        expect(request.mock.calls[1]).toEqual(["test-only-b", original[1], original[2]]);
        expect(window.sessionStorage.getItem(intentKey)).toBe(stored);
        expect(container.textContent).toContain("We're confirming your restore request.");

        await act(async () => root.render(<TestLocalization>{null} </TestLocalization>));
        await render(null, [], { ...server, updatedAt: "2026-09-02T16:00:00.000Z" });
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "restore" });
        await click("Retry pending request");
        expect(request).toHaveBeenCalledTimes(3);
        expect(request.mock.calls[2]).toEqual(original);
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();
        expect(container.textContent).toContain("That restore request was already accepted.");
    });

    it.each([undefined, "", "user-b", { id: "user" }])("does not treat caller page identity %j as authority", async (expectedPageUserId) => {
        const result = await manageServerBackup({
            serverId: server.serverId,
            backupId: backup.backupId,
            action: "restore-backup",
            expectedUpdatedAt: server.updatedAt,
            requestId: "11111111-1111-4111-8111-111111111111",
        }, expectedPageUserId);
        expect(result).toMatchObject({ ok: false, retrySameRequest: true });
        expect(request).not.toHaveBeenCalled();
    });
});

it.each([
    ["build_mismatch", "different game/mod build"],
    ["installed_build_unknown", "installed game/mod version has not been confirmed"],
    ["backup_build_unknown", "no recorded game/mod version"],
    ["restore_in_progress", "already part of a restore operation"],
] as const)("explains %s beside the disabled restore and in its tooltip", async (restoreUnavailableReason, message) => {
    await render(null, [{ ...backup, canRestore: false, restoreUnavailableReason }]);
    expect(button("Restore save").disabled).toBe(true);
    expect(button("Restore save").title).toContain(message);
    expect(container.textContent).toContain(message);
});

const stopped = { ...server, operationState: "stopped", observedGameState: "stopped" };
const second: MyServerBackupSummary = { ...backup, backupId: "55555555-5555-4555-8555-555555555555", createdAt: "2026-09-02T09:00:00.000Z" };

// Pins the browser's reported time zone without changing how dates are formatted.
function viewerTimeZone(timeZone: string) {
    const real = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...real, timeZone });
}

// Normalizes the narrow spaces ICU places before AM/PM.
function text(value: string | null | undefined) {
    return (value ?? "").replace(/\s/gu, " ");
}

describe("ManagedServerBackups owner experience", () => {
    const backupInProgress: MyServerBackupStatus = {
        ...activeStatus,
        updatedAt: "2026-09-02T14:59:30.000Z",
        job: { ...activeStatus.job!, action: "backup", progress: "Saving the campaign" },
    };
    const stoppedForBackup: MyServerSummary = {
        ...server,
        updatedAt: backupInProgress.updatedAt,
        operationState: "maintenance",
        observedGameState: "stopped",
        runtimeInsight: {
            desiredState: "running", observedAt: backupInProgress.updatedAt, allowedActions: [],
            crashLoopDetected: false, failureCode: null, failureMessage: null,
            recommendedAction: null, recommendation: null, start: null,
        },
    };
    const stoppedForBackupMessage = "The server is temporarily stopped for this backup";
    const queuedWhileRunningMessage = "Backup queued — your server keeps running until the backup starts.";
    const queuedBackup: MyServerBackupStatus = {
        ...backupInProgress,
        observedGameState: "running",
        job: { ...backupInProgress.job!, state: "queued", progress: "Waiting to begin" },
    };
    const runningDuringQueue: MyServerSummary = {
        ...stoppedForBackup,
        observedGameState: "running",
    };

    it("explains the actual restart condition even when the last observation was failed", async () => {
        vi.mocked(window.confirm).mockReturnValueOnce(false);
        await render({ ...activeStatus, job: null, observedGameState: "failed", operationState: "degraded" });
        await click("Restore save");
        expect(window.confirm).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/running.*disconnected.*running or asleep.*set to run.*stopped/u));
        expect(request).not.toHaveBeenCalled();
    });

    it("confirms the brief interruption before backing up a running server, but not a stopped one", async () => {
        const confirm = vi.mocked(window.confirm);
        confirm.mockReturnValueOnce(false);
        await render();
        await click("Create backup");
        expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Connected players will be disconnected"));
        expect(confirm.mock.calls[0][0]).toContain("stop briefly while the backup is made");
        expect(request).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();

        confirm.mockClear();
        request.mockResolvedValueOnce({ outcome: "accepted", jobId: activeStatus.job!.jobId, action: "backup" });
        await render(null, [backup], stopped);
        await click("Create backup");
        expect(confirm).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it("uses neutral queued copy when polling pauses even if the latest observation is fresh", async () => {
        await render(queuedBackup, [backup], runningDuringQueue);
        expect(container.textContent).toContain(queuedWhileRunningMessage);
        expect(container.textContent).not.toContain(stoppedForBackupMessage);

        await advance(16 * 60_000);
        const updatedAt = new Date().toISOString();
        await render({ ...queuedBackup, updatedAt }, [backup], {
            ...runningDuringQueue,
            updatedAt,
            runtimeInsight: { ...runningDuringQueue.runtimeInsight!, observedAt: updatedAt },
        });
        expect(container.textContent).toContain("Automatic status updates have paused");
        expect(container.textContent).toContain("Backup queued.");
        expect(container.textContent).not.toContain(queuedWhileRunningMessage);
    });

    it("drops the running claim when the observation ages out before polling pauses", async () => {
        await render(queuedBackup, [backup], runningDuringQueue);
        expect(container.textContent).toContain(queuedWhileRunningMessage);

        await advance(7 * 60_000);
        expect(container.textContent).toContain("Backup queued.");
        expect(container.textContent).not.toContain(queuedWhileRunningMessage);
        expect(container.textContent).not.toContain("Automatic status updates have paused");
    });

    it("shows progress without attributing a fresh stop to a backup with no start timestamp", async () => {
        await render(backupInProgress, [backup], stoppedForBackup);
        expect(container.textContent).toContain("Saving the campaign");
        expect(container.textContent).not.toContain(stoppedForBackupMessage);
        expect(container.textContent).not.toContain("will start again automatically");
    });

    it("does not attribute a stop observed while queued to the backup after it starts", async () => {
        await render({ ...queuedBackup, observedGameState: "stopped" }, [backup], stoppedForBackup);
        expect(container.textContent).toContain("Backup queued.");
        expect(container.textContent).not.toContain(queuedWhileRunningMessage);

        await render(backupInProgress, [backup], stoppedForBackup);
        expect(container.textContent).toContain("Saving the campaign");
        expect(container.textContent).not.toContain(stoppedForBackupMessage);
        expect(container.textContent).not.toContain("will start again automatically");
    });

    it("shows progress without downtime copy when a started backup still observes the game running", async () => {
        request.mockResolvedValueOnce({ outcome: "accepted", jobId: activeStatus.job!.jobId, action: "backup" });
        await render();
        await click("Create backup");
        await render({ ...backupInProgress, observedGameState: "running" });
        expect(container.textContent).toContain("Saving the campaign");
        expect(container.textContent).not.toContain(stoppedForBackupMessage);
        expect(container.textContent).not.toContain("Backup queued");
    });

    it("does not announce an earlier job's outcome on load, but reports jobs watched on this page", async () => {
        viewerTimeZone("America/Chicago");
        const finished: MyServerBackupStatus = { ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            job: { ...activeStatus.job!, action: "backup", state: "succeeded" } };
        await render(finished, [backup, second], stopped);
        expect(container.textContent).not.toContain("Backup completed.");
        expect(text(container.textContent)).toContain("Last backup: Sep 2, 2026, 4:00 AM CDT");

        const watchedJobId = "66666666-6666-4666-8666-666666666666";
        await render({ ...finished, job: { ...finished.job!, jobId: watchedJobId, state: "running" } }, [backup, second], stopped);
        await render({ ...finished, job: { ...finished.job!, jobId: watchedJobId, state: "succeeded" } }, [backup, second], stopped);
        expect(container.textContent).toContain("Backup completed.");
        expect(container.textContent).not.toContain("Last backup:");
    });

    it("keeps request feedback beside Create backup instead of below the history", async () => {
        request.mockResolvedValueOnce({ outcome: "accepted", jobId: activeStatus.job!.jobId, action: "backup" });
        await render(null, [backup, second], stopped);
        await click("Create backup");
        const list = container.querySelector("ul")!;
        const accepted = [...container.querySelectorAll("p")].find((paragraph) => paragraph.textContent === "Backup request accepted.");
        expect(accepted).toBeDefined();
        expect(accepted!.closest('[aria-live="polite"]')).not.toBeNull();
        expect(list.contains(accepted!)).toBe(false);
        expect(accepted!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The acceptance note gives way to the job's own outcome.
        await render({ ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            job: { ...activeStatus.job!, action: "backup", state: "succeeded" } }, [backup, second], stopped);
        expect(container.textContent).toContain("Backup completed.");
        expect(container.textContent).not.toContain("Backup request accepted.");
    });

    it("shows a restore result inside the row that requested it", async () => {
        request.mockRejectedValueOnce(new MyServersApiError("backup_build_mismatch", "Incompatible"));
        await render(null, [backup, second], stopped);
        const rows = container.querySelectorAll("ul > li");
        await act(async () => rows[1].querySelector("button")!.click());
        await advance(0);
        expect(rows[1].textContent).toContain("currently installed game and mod version");
        expect(rows[0].textContent).not.toContain("currently installed game and mod version");
    });

    it("does not show the unconfirmed-outcome notice while a request is merely in flight", async () => {
        let respond!: (value: unknown) => void;
        request.mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
        await render(null, [backup], stopped);
        await click("Create backup");
        expect(button("Submitting…").disabled).toBe(true);
        expect(container.textContent).not.toContain("We're confirming");
        expect(container.textContent).not.toContain("Retry pending request");
        await act(async () => respond({ outcome: "accepted", jobId: activeStatus.job!.jobId, action: "backup" }));
        await advance(0);
        expect(container.textContent).not.toContain("We're confirming");
        expect(container.textContent).toContain("Backup request accepted.");
    });

    it("explains a genuinely unconfirmed backup in plain language and retries the same request", async () => {
        request.mockRejectedValueOnce(new Error("Accepted response was lost"));
        await render(null, [backup], stopped);
        await click("Create backup");
        expect(container.textContent).toContain("We're confirming your backup request.");
        expect(container.textContent).not.toContain("request ID");
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "backup" });
        await click("Retry pending request");
        expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
    });

    it("collapses expired backups behind a toggle and keeps the current history visible", async () => {
        const expired = (backupId: string): MyServerBackupSummary => ({ ...backup, backupId, restoreState: "expired", canRestore: false, restoreUnavailableReason: "expired" });
        await render(null, [expired("expired-1"), backup, expired("expired-2"), second, expired("expired-3")], stopped);
        const visibleRows = () => [...container.querySelectorAll("li")].filter((row) => row.closest("[hidden]") === null);
        expect(visibleRows()).toHaveLength(2);
        expect(button("Show 3 expired backups").getAttribute("aria-expanded")).toBe("false");
        await click("Show 3 expired backups");
        expect(visibleRows()).toHaveLength(5);
        expect(visibleRows().slice(0, 2).every((row) => !row.textContent!.includes("Expired"))).toBe(true);
        expect(button("Hide expired backups").getAttribute("aria-expanded")).toBe("true");
        await click("Hide expired backups");
        expect(visibleRows()).toHaveLength(2);
    });

    it("renders UTC on the server, then the viewer's local time with a zone label after hydration", async () => {
        viewerTimeZone("America/Chicago");
        const errors: unknown[] = [];
        const element = <TestLocalization>{<ManagedServerPollingProvider>
            <ManagedServerBackups userId="user" server={stopped} backups={[backup]} status={null} />
        </ManagedServerPollingProvider>} </TestLocalization>;
        const html = renderToStaticMarkup(element);
        expect(text(html)).toContain("Sep 1, 2026, 2:45 PM UTC");
        const hydrated = document.createElement("div");
        hydrated.innerHTML = html;
        document.body.append(hydrated);
        const hydratedRoot = await act(async () => hydrateRoot(hydrated, element, { onRecoverableError: (error) => errors.push(error) }));
        await advance(0);
        expect(errors).toEqual([]);
        expect(text(hydrated.querySelector("time")!.textContent)).toBe("Sep 1, 2026, 9:45 AM CDT");
        expect(text(hydrated.textContent)).toContain("Retained until Sep 30, 2026, 9:45 AM CDT");
        await act(async () => hydratedRoot.unmount());
        hydrated.remove();
    });
});

// Resolves real English messages without reading cookies in standalone tests.
vi.mock("@/app/lib/localization/server", () => ({
    getLocale: async () => "en",
    getMessages: async () => serverTestMessages,
    getTranslations: async (namespace: keyof typeof serverTestMessages) => createTranslator("en", serverTestMessages[namespace]),
}));

it("re-reads backup history that failed to load, a bounded number of times, instead of asking for a refresh", async () => {
    const notice = "Backup history couldn’t be loaded just now, so backup actions are paused. It will reload automatically.";
    await render(null, [], server, "user", notice);
    expect(container.textContent).toContain(notice);
    expect(container.textContent).not.toContain("Refresh before");
    router.refresh.mockClear();
    await advance(9_999);
    expect(router.refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // Each refresh that still fails renders new props; retries stop after five attempts.
    for (let attempt = 0; attempt < 6; attempt += 1) {
        await render(null, [], server, "user", notice);
        await advance(10_000);
    }
    expect(router.refresh).toHaveBeenCalledTimes(5);
});

const campaignSaveId = "77777777-7777-4777-8777-777777777777";
const autosaves: ManagedServerAutosaves = {
    saveId: campaignSaveId,
    campaignName: "Northern March",
    items: [
        { generation: "current", byteSize: 12_582_912, lastModifiedAt: "2026-09-02T14:56:00.000Z", observedAt: "2026-09-02T14:58:00.000Z" },
        { generation: "backup1", byteSize: 12_058_624, lastModifiedAt: "2026-09-02T14:41:00.000Z", observedAt: "2026-09-02T14:58:00.000Z" },
        { generation: "backup2", byteSize: 11_534_336, lastModifiedAt: "2026-09-02T14:26:00.000Z", observedAt: "2026-09-02T14:58:00.000Z" },
    ],
};

// Renders the Backups tab with the active campaign's autosaves above retained backups.
async function renderAutosaves({ currentServer = stopped, items = autosaves.items, autosaveLoadError, status = null, withAutosaves = true }: {
    currentServer?: MyServerSummary; items?: ManagedServerAutosaves["items"]; autosaveLoadError?: string;
    status?: MyServerBackupStatus | null; withAutosaves?: boolean;
} = {}) {
    await act(async () => root.render(
        <TestLocalization>{<ManagedServerPollingProvider>
            <ManagedServerBackups userId="user" server={currentServer} backups={[backup]} status={status}
                autosaves={withAutosaves ? { ...autosaves, items } : null} autosaveLoadError={autosaveLoadError} />
        </ManagedServerPollingProvider>} </TestLocalization>,
    ));
    await advance(0);
}

// Finds the recent autosaves group inside the backups card, if it rendered.
function autosaveSection() {
    return [...container.querySelectorAll("section section")].find((candidate) => candidate.querySelector("h3")?.textContent?.startsWith("Recent autosaves")) ?? null;
}

function loadButtons() {
    return Array.from(container.querySelectorAll("button")).filter((candidate) => candidate.textContent === "Load autosave");
}

describe("ManagedServerBackups recent autosaves", () => {
    it("offers no restore action for unfamiliar generations", async () => {
        const extra = { ...autosaves.items[0], generation: "pre-restart" };
        await renderAutosaves({ items: [...autosaves.items, extra] as ManagedServerAutosaves["items"] });
        expect(autosaveSection()!.querySelectorAll("li")).toHaveLength(3);
        expect(loadButtons()).toHaveLength(2);
    });

    it("lists the current save and both earlier autosaves above the retained backups", async () => {
        await renderAutosaves();
        const section = autosaveSection()!;
        expect(section.querySelector("h3")!.textContent).toBe("Recent autosaves · Northern March");
        const rows = [...section.querySelectorAll("li")];
        expect(rows.map((row) => row.querySelector("p")!.textContent)).toEqual(["Current save", "Earlier autosave 1", "Earlier autosave 2"]);
        expect(rows[0].textContent).toContain("In use");
        // Absolute times follow the viewer's zone; the age and size follow them on the same line.
        expect(rows[0].querySelector("time")!.dateTime).toBe("2026-09-02T14:56:00.000Z");
        expect(text(rows[0].querySelector("time")!.parentElement!.textContent)).toBe(`${text(rows[0].querySelector("time")!.textContent)} · 4 minutes ago · 12.0 MB`);
        expect(text(rows[1].querySelector("time")!.parentElement!.textContent)).toBe(`${text(rows[1].querySelector("time")!.textContent)} · 19 minutes ago · 11.5 MB`);
        expect(text(rows[2].querySelector("time")!.parentElement!.textContent)).toContain("34 minutes ago");
        expect(rows[0].querySelector("button")).toBeNull();
        expect(loadButtons()).toHaveLength(2);
        expect(loadButtons().every((candidate) => !candidate.disabled)).toBe(true);
        const retained = container.querySelector('ul[aria-label="Retained save backups"]')!;
        expect(section.compareDocumentPosition(retained) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(button("Restore save").disabled).toBe(false);
    });

    it("renders absolute times on the server and adds relative ages only after hydration", async () => {
        const errors: unknown[] = [];
        const element = <TestLocalization>{<ManagedServerPollingProvider>
            <ManagedServerBackups userId="user" server={stopped} backups={[backup]} status={null} autosaves={autosaves} />
        </ManagedServerPollingProvider>} </TestLocalization>;
        const html = renderToStaticMarkup(element);
        expect(text(html)).toContain("Sep 2, 2026, 2:56 PM UTC");
        expect(html).not.toContain("minutes ago");
        const hydrated = document.createElement("div");
        hydrated.innerHTML = html;
        document.body.append(hydrated);
        const hydratedRoot = await act(async () => hydrateRoot(hydrated, element, { onRecoverableError: (error) => errors.push(error) }));
        await advance(0);
        expect(errors).toEqual([]);
        expect(hydrated.textContent).toContain("4 minutes ago");
        await act(async () => hydratedRoot.unmount());
        hydrated.remove();
    });

    it.each([
        ["running", { ...server, operationState: "running", observedGameState: "running" }, null],
        ["stopping", { ...stopped, operationState: "stopping", observedGameState: "running" }, null],
        ["still observed running", stopped, { serverId: server.serverId, updatedAt: server.updatedAt, operationState: "stopped", observedGameState: "running", job: null }],
    ] as const)("disables loading while the server is %s and says why", async (_state, currentServer, status) => {
        await renderAutosaves({ currentServer, status });
        expect(loadButtons()).toHaveLength(2);
        for (const candidate of loadButtons()) {
            expect(candidate.disabled).toBe(true);
            expect(candidate.title).toBe("Stop the game server before loading an earlier autosave.");
        }
        expect(container.querySelector("section")!.textContent).toContain("Stop the game server before loading an earlier autosave.");
    });

    it.each(["running", "stopped"] as const)("explains the required recovery step for a drifted stopped game desired %s", async desiredState => {
        await renderAutosaves({ currentServer: { ...stopped, operationState: "drifted", runtimeInsight: {
            desiredState, observedAt: null, allowedActions: desiredState === "running" ? ["stop"] : [],
            crashLoopDetected: false, failureCode: "game_crashed_during_load", failureMessage: "Load failed.",
            recommendedAction: "review-backups", recommendation: "Review recovery.", start: null,
        } } });
        const waiting = "The game was last observed stopped. Start and recovery tools unlock after server checks confirm readiness.";
        const advice = desiredState === "stopped" ? waiting : "Stop the game server before loading an earlier autosave.";
        expect(container.querySelector("section")!.textContent).toContain(advice);
        for (const candidate of loadButtons()) {
            expect(candidate.disabled).toBe(true);
            expect(candidate.title).toBe(advice);
        }
        await renderAutosaves();
        expect(loadButtons().every(candidate => !candidate.disabled)).toBe(true);
    });

    it("confirms with the autosave time and submits the exact campaign, generation and generation check", async () => {
        const confirm = vi.mocked(window.confirm);
        confirm.mockReturnValueOnce(false);
        await renderAutosaves();
        await act(async () => loadButtons()[1].click());
        await advance(0);
        const savedAt = text(container.querySelectorAll("section li")[2].querySelector("time")!.textContent);
        expect(savedAt).toMatch(/^Sep 2, 2026, /u);
        expect(text(confirm.mock.calls[0][0])).toContain(`Load the autosave from ${savedAt}?`);
        expect(confirm.mock.calls[0][0]).toContain("A safety backup of the current save is taken first, so you can undo this from Backups.");
        expect(request).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();

        request.mockResolvedValueOnce({ outcome: "enqueued", jobId: activeStatus.job!.jobId, action: "restore" });
        await act(async () => loadButtons()[1].click());
        await advance(0);
        expect(request).toHaveBeenCalledExactlyOnceWith("test-only", {
            serverId: server.serverId,
            saveId: campaignSaveId,
            generation: "backup2",
            action: "restore-save-generation",
            expectedLastModifiedAt: "2026-09-02T14:26:00.000Z",
            expectedUpdatedAt: stopped.updatedAt,
        }, expect.stringMatching(/^[0-9a-f-]{36}$/u));
        expect(container.querySelectorAll("section li")[2].textContent).toContain("Save restore request accepted.");
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();

        // The existing backup-status polling reports the restore; its success reloads both lists once more.
        await renderAutosaves({ status: { ...activeStatus, operationState: "maintenance", observedGameState: "stopped" } });
        expect(container.textContent).toContain("Verifying restored save");
        expect(loadButtons().every((candidate) => candidate.disabled)).toBe(true);
        expect(button("Restore save").disabled).toBe(true);
        router.refresh.mockClear();
        await renderAutosaves({ status: { ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            updatedAt: "2026-09-02T15:01:00.000Z", job: { ...activeStatus.job!, state: "succeeded" } } });
        expect(container.textContent).toContain("Save restore completed.");
        expect(router.refresh).toHaveBeenCalled();
        const refreshes = router.refresh.mock.calls.length;
        await renderAutosaves({ status: { ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            updatedAt: "2026-09-02T15:01:00.000Z", job: { ...activeStatus.job!, state: "succeeded" } } });
        expect(router.refresh).toHaveBeenCalledTimes(refreshes);
    });

    it("reloads the autosaves and explains a load the server refused because its autosaves changed", async () => {
        request.mockResolvedValueOnce({ outcome: "enqueued", jobId: activeStatus.job!.jobId, action: "restore" });
        await renderAutosaves();
        await act(async () => loadButtons()[0].click());
        await advance(0);
        expect(request.mock.calls[0][1]).toMatchObject({ generation: "backup1", expectedLastModifiedAt: "2026-09-02T14:41:00.000Z" });
        router.refresh.mockClear();
        await renderAutosaves({ status: { ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            updatedAt: "2026-09-02T15:01:00.000Z", job: { ...activeStatus.job!, state: "failed" } } });
        await advance(0);
        expect(router.refresh).toHaveBeenCalledOnce();
        const row = container.querySelectorAll("section li")[1];
        expect(row.textContent).toContain("The autosave wasn’t loaded. The list now shows the server’s current autosaves, so check the save times before trying again.");
        expect(row.textContent).not.toContain("Save restore request accepted.");
        // The outcome is reported once, not on every later status read.
        await renderAutosaves({ status: { ...activeStatus, operationState: "stopped", observedGameState: "stopped",
            updatedAt: "2026-09-02T15:01:00.000Z", job: { ...activeStatus.job!, state: "failed" } } });
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it("reloads the autosaves once when it sees the server stop, so the list includes the shutdown autosave", async () => {
        const running = { serverId: server.serverId, updatedAt: server.updatedAt, operationState: "running", observedGameState: "running", job: null } as const;
        await renderAutosaves({ status: running });
        router.refresh.mockClear();
        await renderAutosaves({ status: { ...running, operationState: "stopping" } });
        expect(router.refresh).not.toHaveBeenCalled();
        await renderAutosaves({ status: { ...running, operationState: "stopped", observedGameState: "stopped", updatedAt: "2026-09-02T15:01:00.000Z" } });
        expect(router.refresh).toHaveBeenCalledOnce();
        await renderAutosaves({ status: { ...running, operationState: "stopped", observedGameState: "stopped", updatedAt: "2026-09-02T15:02:00.000Z" } });
        expect(router.refresh).toHaveBeenCalledOnce();
    });

    it("does not reload a page that opened with the server already stopped", async () => {
        router.refresh.mockClear();
        await renderAutosaves();
        await advance(1_000);
        expect(router.refresh).not.toHaveBeenCalled();
    });

    it("reports a precondition failure beside the autosave and forgets the request", async () => {
        request.mockRejectedValueOnce(new MyServersApiError("operation_failed", "That autosave is no longer available. Refresh Saves and choose another one."));
        await renderAutosaves();
        await act(async () => loadButtons()[0].click());
        await advance(0);
        const row = container.querySelectorAll("section li")[1];
        expect(row.textContent).toContain("That autosave couldn’t be loaded. Make sure the game server is stopped, then refresh and choose an autosave that is still listed.");
        expect(container.textContent).not.toContain("Retry pending request");
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();
        expect(revalidatePath).toHaveBeenCalledWith(`/servers/${server.serverId}`);
        expect(loadButtons()[0].disabled).toBe(false);
    });

    it("retains an unconfirmed autosave restore and blocks other restores until the same request is reconciled", async () => {
        request.mockRejectedValueOnce(new Error("Accepted response was lost"));
        await renderAutosaves();
        await act(async () => loadButtons()[0].click());
        await advance(0);
        const original = request.mock.calls[0];
        expect(original[1]).toMatchObject({ generation: "backup1", saveId: campaignSaveId, action: "restore-save-generation" });
        expect(container.textContent).toContain("We're confirming your restore request.");
        // Past any bounded polling window, so only the retained intent blocks mutations.
        await advance(16 * 60_000);
        for (const candidate of [...loadButtons(), button("Restore save")]) {
            expect(candidate.disabled).toBe(true);
            expect(candidate.title).toBe("Reconcile the pending backup request first.");
        }
        request.mockResolvedValueOnce({ outcome: "existing", jobId: activeStatus.job!.jobId, action: "restore" });
        await click("Retry pending request");
        expect(request.mock.calls[1]).toEqual(original);
        expect(window.sessionStorage.getItem(intentKey)).toBeNull();
        expect(container.textContent).toContain("That restore request was already accepted.");
    });

    it.each([
        ["only the current save", [autosaves.items[0]]],
        ["nothing yet", []],
    ] as const)("shows the empty state when the server has %s", async (_case, items) => {
        await renderAutosaves({ items });
        expect(container.textContent).toContain("No earlier autosaves yet. They appear after the server has autosaved a few times.");
        expect(loadButtons()).toHaveLength(0);
        expect(autosaveSection()!.querySelectorAll("li")).toHaveLength(items.length);
        expect(container.textContent).not.toContain("Stop the game server before loading");
    });

    it("keeps retained backups usable when the autosaves could not be read", async () => {
        const notice = "Recent autosaves couldn’t be loaded just now. Retained backups are unaffected; refresh the page to try again.";
        await renderAutosaves({ withAutosaves: false, autosaveLoadError: notice });
        const section = autosaveSection()!;
        expect(section.querySelector("h3")!.textContent).toBe("Recent autosaves");
        expect(section.querySelector('[role="status"]')!.textContent).toBe(notice);
        expect(container.textContent).not.toContain("No earlier autosaves yet");
        expect(loadButtons()).toHaveLength(0);
        expect(button("Restore save").disabled).toBe(false);
        expect(button("Create backup").disabled).toBe(false);
    });

    it("omits the section when no campaign autosaves were provided", async () => {
        await renderAutosaves({ withAutosaves: false });
        expect(autosaveSection()).toBeNull();
        expect(container.textContent).not.toContain("Recent autosaves");
    });

    it.each(["support", "admin"] as const)("lists autosaves without a load control for %s access", async (accessRole) => {
        await renderAutosaves({ currentServer: { ...stopped, accessRole } });
        expect(container.textContent).toContain("Earlier autosave 1");
        expect(loadButtons()).toHaveLength(0);
        expect(container.textContent).not.toContain("Stop the game server before loading");
    });
});
