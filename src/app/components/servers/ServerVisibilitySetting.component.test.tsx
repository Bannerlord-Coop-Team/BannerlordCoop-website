import { createTranslator } from "@/app/lib/localization/translator";
import { TestLocalization, serverTestMessages } from "@/app/components/servers/ManagedServerLocalization.test-utils";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServerVisibilitySetting } from "./ServerVisibilitySetting";
const mocks = vi.hoisted(() => ({ update: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/servers/server-visibility-actions", () => ({ setServerVisibility: mocks.update }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
let container: HTMLDivElement;
let root: Root;
const props = { serverId: "aaaaaaaa-1111-4111-8111-111111111111", accessRole: "owner" as const, expectedUpdatedAt: "2026-09-10T00:00:00.000Z" };
beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    mocks.update.mockReset(); mocks.refresh.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("requires campaign consent to list a known open server", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => root.render(<TestLocalization><ServerVisibilitySetting {...props} serverAccess="open" serverAccessPending={false} visibility="private" /></TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Anyone can find and join this server without a password and play in the campaign."));
    expect(mocks.update).not.toHaveBeenCalled();
});

it.each([true, false, undefined])("skips the join warning only for a proven password (pending %s)", async serverAccessPending => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => root.render(<TestLocalization><ServerVisibilitySetting {...props} serverAccess="password" serverAccessPending={serverAccessPending} visibility="private" /></TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("public directory with its game address"));
    expect(confirm.mock.calls[0][0]?.includes("anyone can find and join it and play in the campaign")).toBe(serverAccessPending !== false);
    expect(mocks.update).not.toHaveBeenCalled();
});

it("defaults missing visibility to private and requires explicit publishing confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} />} </TestLocalization>));
    expect(container.querySelector("summary")?.textContent).toContain("Private");
    expect(container.textContent).toContain("public directory with its game address");
    expect(container.textContent).toContain("does not grant management access or change game connection permissions");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("If this server has no password, anyone can find and join it and play in the campaign."));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("public directory with its game address"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("does not grant management access or change game connection permissions"));
    expect(mocks.update).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    mocks.update.mockResolvedValue({ ok: true, message: "Published" });
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ serverId: props.serverId, visibility: "public", expectedUpdatedAt: props.expectedUpdatedAt, requestId: expect.any(String) }));
    expect(mocks.refresh).toHaveBeenCalled();
});
it.each(["throw", "error"] as const)("retries the identical UUID and input after an uncertain %s response", async failure => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    if (failure === "throw") mocks.update.mockRejectedValueOnce(new Error("Network lost"));
    else mocks.update.mockResolvedValueOnce({ ok: false, message: "Response could not be confirmed" });
    mocks.update.mockResolvedValueOnce({ ok: true, message: "Update acknowledged" });
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} />} </TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    const first = mocks.update.mock.calls[0][0];
    expect(mocks.refresh).not.toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(mocks.update.mock.calls[1][0]).toEqual(first);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    // An acknowledgement may be a replay, so it never claims the new preference before refreshed props do.
    expect(container.querySelector("summary")?.textContent).not.toContain("Public");
});
it("uses a new request after an authoritative generation change", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.update.mockResolvedValue({ ok: false, message: "Refresh required" });
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} />} </TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    const first = mocks.update.mock.calls[0][0];
    const expectedUpdatedAt = "2026-09-13T12:00:00.000Z";
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} expectedUpdatedAt={expectedUpdatedAt} />} </TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(mocks.update.mock.calls[1][0].requestId).not.toBe(first.requestId);
    expect(mocks.update.mock.calls[1][0].expectedUpdatedAt).toBe(expectedUpdatedAt);
});
it.each(["manager", "support", "admin"] as const)("%s cannot publish or hide a server", async accessRole => {
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} accessRole={accessRole} visibility="public" />} </TestLocalization>));
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain("Only the server owner");
});
it("can make public server private and reports a stale failure without optimistic success", async () => {
    mocks.update.mockResolvedValue({ ok: false, message: "The server changed. Refresh and try again." });
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} visibility="public" />} </TestLocalization>));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ visibility: "private" }));
    expect(container.querySelector('[role="status"]')?.textContent).toContain("The server changed");
    expect(container.querySelector("summary")?.textContent).toContain("Public");
});

it("shows the selected choice and closes the picker with Escape", async () => {
    await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} />} </TestLocalization>));
    const picker = container.querySelector("details")!;
    const summary = container.querySelector("summary")!;
    expect(container.querySelector('[aria-pressed="true"]')?.textContent).toBe("Private");
    picker.open = true;
    await act(async () => picker.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(picker.open).toBe(false);
    expect(document.activeElement).toBe(summary);
});

it("closes the picker when the pointer or focus moves outside it, but not inside it", async () => {
    await act(async () => root.render(<TestLocalization><button>Elsewhere</button><ServerVisibilitySetting {...props} /></TestLocalization>));
    const picker = container.querySelector("details")!;
    picker.open = true;
    await act(async () => container.querySelector('button[aria-pressed="true"]')!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(picker.open).toBe(true);
    await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(picker.open).toBe(false);
    picker.open = true;
    await act(async () => container.querySelector("button")!.focus());
    expect(picker.open).toBe(false);
});

it("acknowledges a change without a lingering message, then shows the refreshed preference", async () => {
    vi.useFakeTimers();
    try {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        mocks.update.mockResolvedValue({ ok: true, message: "Discovery preference update acknowledged. Refreshing the current setting." });
        await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} />} </TestLocalization>));
        await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
        const announcement = [...container.querySelectorAll('[role="status"]')].find((status) => status.textContent?.includes("acknowledged"));
        // Screen readers hear the acknowledgement; sighted users see "Saving…" in place, so nothing shifts.
        expect(announcement?.className).toBe("sr-only");
        expect(container.querySelector("summary")!.textContent).toContain("Saving…");
        await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} visibility="public" expectedUpdatedAt="2026-09-14T00:00:00.000Z" />} </TestLocalization>));
        expect(container.querySelector("summary")!.textContent).toContain("Public");
        expect(container.textContent).not.toContain("acknowledged");
        // A replay that leaves the preference unchanged still stops saying "Saving…" after a few seconds.
        await act(async () => root.render(<TestLocalization>{<ServerVisibilitySetting {...props} visibility="public" expectedUpdatedAt="2026-09-14T00:00:00.000Z" />} </TestLocalization>));
        await act(async () => container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
        expect(container.querySelector("summary")!.textContent).toContain("Saving…");
        await act(async () => vi.advanceTimersByTimeAsync(6_000));
        expect(container.querySelector("summary")!.textContent).toContain("Public");
        expect(container.textContent).not.toContain("acknowledged");
    } finally { vi.useRealTimers(); }
});

// Resolves real English messages without reading cookies in standalone tests.
vi.mock("@/app/lib/localization/server", () => ({
    getLocale: async () => "en",
    getMessages: async () => serverTestMessages,
    getTranslations: async (namespace: keyof typeof serverTestMessages) => createTranslator("en", serverTestMessages[namespace]),
}));
