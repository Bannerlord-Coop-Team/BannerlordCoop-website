import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2ServerView } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

afterEach(() => vi.unstubAllGlobals());

/** Opens the Settings tab of the server with `change`. */
async function openSettings(change: Partial<V2ServerView>) {
    const status = displayStatus("STOPPED");
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/status") ? status : { ...server, ...change })));
    return render(<ServerPage server={{ ...server, ...change }} status={status} isOwner initialTab="settings" />);
}

it("lists the crashes newest first, each with a reason in words and the mod the game named, and copies the exact version", async () => {
    const digest = `sha256:fd0ca762d872${"e6".repeat(26)}`;
    const { container, unmount } = await openSettings({
        image_digest: digest,
        crash_notices: [
            { occurred_at: "2026-12-01T10:00:00Z", times: 1, exit_code: 137, reason: "OUT_OF_MEMORY", mod: null },
            { occurred_at: new Date().toISOString(), times: 30, exit_code: 134, reason: "MOD_FAILED", mod: "BrokenMod" },
        ],
    });
    const named = messages["crash.MOD_FAILED"].replace("{mod}", "BrokenMod");
    expect([...container.querySelectorAll("[aria-labelledby=crashes-heading] li > span:first-of-type")].map(({ textContent }) => textContent)).toEqual([`${named} × 30`, messages["crash.OUT_OF_MEMORY"]]);
    expect(container.querySelector("[role=alert]")!.textContent).toContain(named);

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    expect(container.textContent).toContain("sha256:fd0ca762d872");
    await act(async () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent === messages["settings.copyVersion"])!.click());
    expect(writeText).toHaveBeenCalledWith(digest);
    await unmount();
});

it("says so when there was no crash and when the version is not known yet", async () => {
    const { container, unmount } = await openSettings({});
    expect(container.textContent).toContain(messages["crash.none"]);
    expect(container.textContent).toContain(messages["settings.versionUnknown"]);
    await unmount();
});
