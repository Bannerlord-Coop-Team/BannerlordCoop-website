import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setManagedServerAccess } from "@/app/servers/managed-server-actions";
import { TestLocalization } from "./ManagedServerLocalization.test-utils";
import { CurrentGamePassword, ServerAccessPanel } from "./ServerAccessPanel";

vi.mock("@/app/lib/auth/impersonation-selection", () => ({ hasImpersonationSelection: mocks.viewAs }));
const mocks = vi.hoisted(() => ({ viewAs: vi.fn(), read: vi.fn(), request: vi.fn(), auth: vi.fn(), refresh: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/app/lib/hosting/my-servers-server", () => ({ getMyServerPassword: mocks.read }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: mocks.auth }));
vi.mock("@/app/lib/hosting/my-servers", async original => ({ ...await original<object>(), requestServerAccess: mocks.request }));

const target = { serverId: "f331121a-aeca-4ab1-9468-e613dbe1b4d5", expectedUpdatedAt: "2026-11-02T05:00:00.000Z" };
let container: HTMLDivElement;
let root: Root;
function session(id: string) {
    mocks.auth.mockResolvedValue({ auth: {
        getUser: async () => ({ data: { user: { id: "owner" } } }),
        getSession: async () => ({ data: { session: { access_token: "verified", user: { id } } } }),
    } });
}
beforeEach(() => {
    vi.resetAllMocks();
    mocks.viewAs.mockResolvedValue(false);
    session("owner");
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function render(serverAccess: "password" | "open", running = false, revision = target.expectedUpdatedAt,
    visibility: "public" | "private" = revision === target.expectedUpdatedAt ? "public" : "private", serverAccessPending?: boolean) {
    await act(async () => root.render(<TestLocalization>
        <ServerAccessPanel {...target} expectedUpdatedAt={revision} serverAccess={serverAccess} serverAccessPending={serverAccessPending}
            currentPassword={<CurrentGamePassword key={revision} serverId={target.serverId} />}
            visibility={visibility} busy={false} running={running}>
            <span>Legacy password form</span>
        </ServerAccessPanel>
    </TestLocalization>));
}
async function click(label: string) {
    const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.startsWith(label));
    await act(async () => button!.click());
}

it.each(["pagehide", "return", "sign-out", "revision", "reset"])("drops a delayed reveal after %s", async reason => {
    const response = Promise.withResolvers<{ password: string; restartPending: boolean }>();
    mocks.read.mockReturnValueOnce(response.promise);
    await render("password");
    await click("Show password");
    expect(mocks.read).toHaveBeenCalledOnce();
    if (reason === "revision") await render("password", false, "2026-11-02T05:01:00.000Z");
    else if (reason === "reset") {
        mocks.request.mockResolvedValueOnce({ generatedPassword: null, restartPending: false });
        await click("Private");
        await click("Save as private");
    } else await act(async () => {
        if (reason === "sign-out") window.dispatchEvent(new StorageEvent("storage", { key: "clear-private-views" }));
        if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
        if (reason === "return") document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => response.resolve({ password: "obsolete", restartPending: false }));
    expect(container.textContent).not.toContain("obsolete");
    expect(container.textContent).toContain("Show password");
});

it("ignores an earlier reply even after a newer reveal completes", async () => {
    const previous = Promise.withResolvers<{ password: string; restartPending: boolean }>();
    mocks.read.mockReturnValueOnce(previous.promise).mockResolvedValueOnce({ password: "latest", restartPending: false });
    await render("password");
    await click("Show password");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await click("Show password");
    await act(async () => previous.resolve({ password: "outdated", restartPending: false }));
    expect(container.querySelector("code")?.textContent).toBe("latest");
});

it("keeps focus on the toggle while showing a password for the next restart and dismissing it", async () => {
    mocks.read.mockResolvedValueOnce({ password: "next-fixture", restartPending: true });
    await render("password", true, target.expectedUpdatedAt, "private", false);
    const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    toggle.focus();
    await click("Show password");
    expect(document.activeElement).toBe(toggle);
    expect(toggle.textContent).toBe("Dismiss");
    expect(container.querySelector("code")?.textContent).toBe("next-fixture");
    expect(container.textContent).toContain("This password applies after the next restart.");
    await click("Dismiss");
    expect(document.activeElement).toBe(toggle);
    expect(toggle.textContent).toBe("Show password");
    expect(container.querySelector("code")).toBeNull();
});

it("never invites players to join without a password before the restart", async () => {
    await render("open", true, target.expectedUpdatedAt, "public", true);
    expect(container.textContent).toContain("No password will be required after the next restart.");
    expect(container.textContent).not.toContain("anyone can join");
    await render("password");
    mocks.read.mockResolvedValueOnce({ password: null, restartPending: true });
    await click("Show password");
    expect(container.textContent).toContain("No password will be required after the next restart.");
    expect(container.textContent).not.toContain("anyone can join");
});

it("removes a visible value when another tab signs out or visibility changes", async () => {
    mocks.read.mockResolvedValue({ password: "visible-fixture", restartPending: false });
    await render("password");
    await click("Show password");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(container.querySelector("code")).toBeNull();
    await click("Show password");
    await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: "clear-private-views" })); });
    expect(container.querySelector("code")).toBeNull();
});

it("reveals only on demand, copies verbatim and drops the value on dismissal or revision change", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const password = "  hidden <fixture>  ";
    mocks.read.mockResolvedValueOnce({ password }).mockResolvedValueOnce({ password: "rotated" });
    await render("password");
    expect(mocks.read).not.toHaveBeenCalled();
    await click("Show password");
    expect(mocks.read).toHaveBeenCalledWith("verified", target.serverId);
    expect(container.querySelector("code")?.textContent).toBe(password);
    await click("Copy password");
    expect(writeText).toHaveBeenCalledWith(password);
    await click("Dismiss");
    expect(container.textContent).not.toContain(password);
    await click("Show password");
    expect(container.querySelector("code")?.textContent).toBe("rotated");
    await render("password", false, "2026-11-02T05:01:00.000Z");
    expect(container.textContent).not.toContain("rotated");
    mocks.read.mockResolvedValueOnce({ password });
    await click("Show password");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(container.querySelector("code")).toBeNull();
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain("hidden");
    expect(mocks.request).not.toHaveBeenCalled();
});

it("shows an open server plainly and isolates old CP failures from the access controls", async () => {
    await render("open", false, target.expectedUpdatedAt, "public", false);
    expect(container.textContent).toContain("No password: anyone can join");
    expect(mocks.read).not.toHaveBeenCalled();
    await render("password");
    mocks.read.mockRejectedValueOnce(new Error("private diagnostic")).mockResolvedValueOnce({ password: null });
    await click("Show password");
    expect(container.textContent).toContain("Couldn’t show the password");
    expect(container.textContent).not.toMatch(/private diagnostic|anyone can join/);
    expect(container.textContent).toContain("Legacy password form");
    await click("Show password");
    expect(container.textContent).toContain("No password: anyone can join");
});

it("blocks password reads under impersonation and after a session switch", async () => {
    await render("password");
    mocks.viewAs.mockResolvedValueOnce(true);
    await click("Show password");
    session("someone-else");
    await click("Show password");
    expect(mocks.read).not.toHaveBeenCalled();
});

it("shows both parts of a listed, protected configuration and confirms opening a running campaign", async () => {
    await render("password", true);
    expect(container.textContent).toContain("Listed · Password required");
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(container.querySelector("details")?.textContent).toContain("Legacy password form");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click("Public");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Anyone can find and join.*play in the campaign[\s\S]*60-second.*restarts/));
    expect(mocks.request).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    mocks.request.mockResolvedValue({ generatedPassword: null, restartQueued: true });
    await click("Public");
    expect(mocks.request).toHaveBeenCalledWith("verified", { ...target, access: "public" }, expect.any(String));
    await render("open", true, target.expectedUpdatedAt, "public", true);
    expect(container.textContent).toContain("after the server restarts");
    expect(container.textContent).toContain("60 seconds");
    expect(mocks.revalidate).toHaveBeenCalledWith("/servers");
    await render("open", true, target.expectedUpdatedAt, "public", false);
    expect(container.textContent).not.toMatch(/60 seconds|after the server restarts/);
});

it("retries generation with the same ID and dismisses the one-time password without persisting it", async () => {
    await render("open");
    mocks.request.mockRejectedValueOnce(new Error("unknown")).mockResolvedValueOnce({ generatedPassword: "test-only-generated", restartPending: true });
    await click("Private");
    await click("Save as private");
    await click("Save as private");
    expect(mocks.request.mock.calls[0]).toEqual(["verified", { ...target, access: "private", password: null }, expect.any(String)]);
    expect(mocks.request.mock.calls[1]).toEqual(mocks.request.mock.calls[0]);
    expect(container.querySelector("code")?.textContent).toBe("test-only-generated");
    expect(container.textContent).toContain("This password applies after the next restart.");
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain("test-only-generated");
    await click("Dismiss");
    expect(container.textContent).not.toContain("test-only-generated");
});

it("does not show a previous generated value after another password change", async () => {
    await render("open");
    const updatedAt = "2026-11-02T05:01:00.000Z";
    mocks.request.mockResolvedValueOnce({ generatedPassword: "previous-fixture", updatedAt, restartQueued: false });
    await click("Private");
    await click("Save as private");
    await render("password", false, updatedAt);
    expect(container.querySelector("code")?.textContent).toBe("previous-fixture");
    await render("password", false, "2026-11-02T05:02:00.000Z");
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toContain("Show password");
});

it("replays the original generation after a lost reply and refresh, preserving the queued restart notice", async () => {
    await render("open");
    mocks.request.mockRejectedValueOnce(new Error("delivery lost"))
        .mockResolvedValueOnce({ generatedPassword: null, restartQueued: true });
    await click("Private");
    await click("Save as private");
    expect(mocks.refresh).toHaveBeenCalled();
    await render("password", false, "2026-11-02T05:01:00.000Z", "private", true);
    await click("Save as private");
    expect(mocks.request.mock.calls[1]).toEqual(mocks.request.mock.calls[0]);
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).not.toContain("The server is private");
    expect(container.textContent).toContain("Show password");
    expect(container.textContent).toContain("60 seconds");
    expect(container.textContent).toContain("may still be able to join without a password");
});

it.each(["public", "private"] as const)("shows a pending %s change without claiming a new restart or applied access", async access => {
    await render(access === "public" ? "password" : "open");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.request.mockResolvedValue({ generatedPassword: null, restartQueued: false, restartPending: true });
    if (access === "private") {
        await click("Private");
        await click("Save as private");
        await render("password", false, "2026-11-02T05:01:00.000Z", "private", true);
    } else {
        await click("Public");
        await render("open", false, target.expectedUpdatedAt, "public", true);
    }
    expect(container.textContent).toContain("after the server restarts");
    expect(container.textContent).toContain(access === "public" ? "“Listed · No password”" : "“Unlisted · Password required”");
    expect(container.textContent).not.toMatch(/The server is private|60 seconds|Configured access/);
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(container.textContent?.includes("may still be able to join without a password")).toBe(access === "private");
});

it("keeps the warning on reopening Settings and clears it only when the summary confirms the restart", async () => {
    const reload = async (pending: boolean) => {
        await act(async () => root.unmount());
        root = createRoot(container);
        await render("password", true, target.expectedUpdatedAt, "private", pending);
    };
    await reload(true);
    expect(container.textContent).toContain("may still be able to join without a password");
    expect(container.textContent).not.toContain("Configured access");
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
    await render("password", true, target.expectedUpdatedAt, "private", false);
    expect(container.textContent).not.toContain("after the server restarts");
    await reload(false);
    expect(container.textContent).toContain("Configured access: Unlisted · Password required");
    expect(container.textContent).not.toContain("may still be able to join");
    expect(container.querySelector('[aria-pressed="true"]')?.textContent).toContain("Private");
    expect(mocks.request).not.toHaveBeenCalled();
});

it("qualifies the configured setting when the summary cannot confirm a restart", async () => {
    await render("password", true, target.expectedUpdatedAt, "private");
    expect(container.textContent).toContain("Configured access: Unlisted · Password required");
    expect(container.textContent).toContain("once the server has restarted after the change");
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
});

it("lets a cleared pending flag override a previously queued restart on replay", async () => {
    await render("open");
    mocks.request.mockResolvedValue({ generatedPassword: null, restartQueued: true, restartPending: false });
    await click("Private");
    await click("Save as private");
    await render("password", false, "2026-11-02T05:01:00.000Z", "private", false);
    expect(container.textContent).toContain("Configured access: Unlisted · Password required");
    expect(container.textContent).toContain("Show password");
    expect(container.textContent).not.toMatch(/60 seconds|may still be able to join/);
});

it.each([true, false])("uses the refreshed Public setting after another tab superseded a Private replay (pending %s)", async restartPending => {
    await render("open");
    mocks.request.mockRejectedValueOnce(new Error("lost reply"))
        .mockResolvedValueOnce({ generatedPassword: null, restartQueued: false, restartPending });
    await click("Private");
    await click("Save as private");
    await render("password", false, "2026-11-02T05:01:00.000Z");
    await click("Save as private");
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    await render("open", false, "2026-11-02T05:02:00.000Z", "public", restartPending);
    expect(container.textContent).toContain(restartPending ? "“Listed · No password”" : "Configured access: Listed · No password");
    expect(container.textContent).not.toMatch(/The server is private|may still be able to join without/);
    expect(container.querySelector("code")).toBeNull();
});

it("refuses a direct Public switch during View as", async () => {
    mocks.viewAs.mockResolvedValueOnce(true);
    expect(await setManagedServerAccess({ ...target, access: "public" }, target.serverId)).toMatchObject({ ok: false, rejected: true });
    expect(mocks.request).not.toHaveBeenCalled();
});

it("submits a typed password without generating or echoing it", async () => {
    await render("open");
    mocks.request.mockResolvedValue({ generatedPassword: null });
    await click("Private");
    await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    const field = container.querySelector<HTMLInputElement>('input[type="password"]')!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "typed password");
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save as private");
    expect(mocks.request).toHaveBeenCalledWith("verified", { ...target, access: "private", password: "typed password" }, expect.any(String));
    expect(container.innerHTML).not.toContain("typed password");
});

it("refuses extra keys, blank private passwords and a changed session before contacting the Edge", async () => {
    for (const input of [{ ...target, access: "public", role: "owner" }, { ...target, access: "private", password: "" }]) {
        expect((await setManagedServerAccess(input, target.serverId)).ok).toBe(false);
    }
    expect(mocks.auth).not.toHaveBeenCalled();
    session("someone-else");
    expect((await setManagedServerAccess({ ...target, access: "public" }, target.serverId)).ok).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
});
