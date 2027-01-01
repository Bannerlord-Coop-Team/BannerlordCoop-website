import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setManagedServerAccess } from "@/app/servers/managed-server-actions";
import { TestLocalization } from "./ManagedServerLocalization.test-utils";
import { ServerAccessPanel } from "./ServerAccessPanel";

vi.mock("@/app/lib/auth/impersonation-selection", () => ({ hasImpersonationSelection: mocks.viewAs }));
const mocks = vi.hoisted(() => ({ viewAs: vi.fn(), request: vi.fn(), auth: vi.fn(), refresh: vi.fn(), revalidate: vi.fn() }));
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
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

async function render(serverAccess: "password" | "open", running = false, revision = target.expectedUpdatedAt) {
    await act(async () => root.render(<TestLocalization>
        <ServerAccessPanel {...target} expectedUpdatedAt={revision} serverAccess={serverAccess} visibility={revision === target.expectedUpdatedAt ? "public" : "private"} busy={false} running={running}>
            <span>Legacy password form</span>
        </ServerAccessPanel>
    </TestLocalization>));
}
async function click(label: string) {
    const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.startsWith(label));
    await act(async () => button!.click());
}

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
    expect(container.textContent).toContain("after restart");
    expect(mocks.revalidate).toHaveBeenCalledWith("/servers");
});

it("retries generation with the same ID and dismisses the one-time password without persisting it", async () => {
    await render("open");
    mocks.request.mockRejectedValueOnce(new Error("unknown")).mockResolvedValueOnce({ generatedPassword: "test-only-generated" });
    await click("Private");
    await click("Save as private");
    await click("Save as private");
    expect(mocks.request.mock.calls[0]).toEqual(["verified", { ...target, access: "private", password: null }, expect.any(String)]);
    expect(mocks.request.mock.calls[1]).toEqual(mocks.request.mock.calls[0]);
    expect(container.querySelector("code")?.textContent).toBe("test-only-generated");
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain("test-only-generated");
    await click("Dismiss");
    expect(container.textContent).not.toContain("test-only-generated");
});

it("replays the original generation after a lost reply and refresh, preserving the queued restart notice", async () => {
    await render("open");
    mocks.request.mockRejectedValueOnce(new Error("delivery lost"))
        .mockResolvedValueOnce({ generatedPassword: null, restartQueued: true });
    await click("Private");
    await click("Save as private");
    expect(mocks.refresh).toHaveBeenCalled();
    await render("password", false, "2026-11-02T05:01:00.000Z");
    await click("Save as private");
    expect(mocks.request.mock.calls[1]).toEqual(mocks.request.mock.calls[0]);
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toContain("The server is private");
    expect(container.textContent).toContain("set your own password");
    expect(container.textContent).toContain("60 seconds");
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
