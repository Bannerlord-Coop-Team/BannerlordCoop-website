import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { ServerBanners } from "./Notices";
import { displayStatus, render, server } from "./page.test-utils";
import { PowerControls } from "./PowerControls";
import { SleepingConsole } from "./SleepingConsole";
import { ActionNotice } from "./ui";
import { useServer } from "./use-server";

afterEach(() => vi.unstubAllGlobals());

/** Renders the power buttons with everything they report, against an API in the given state. */
async function renderPower(kind: V2DisplayStatus["kind"], refusal?: object) {
    const status = displayStatus(kind);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") return Response.json(refusal, { status: 409 });
        return Response.json(url.endsWith("/status") ? status : url.endsWith("/backups") ? [] : server);
    }));
    // The live connection stays silent here; live.component.test.tsx covers it.
    vi.stubGlobal("WebSocket", class { close() {} });
    /** Connects the page's own state to the parts under test. */
    function Power() {
        const view = useServer({ server, status });
        if (kind === "OFFLOADED") return <SleepingConsole view={view} onStarted={() => {}} />;
        return <><ServerBanners view={view} /><PowerControls view={view} onStarted={() => {}} /><ActionNotice view={view} place="power" /></>;
    }
    const { container, unmount } = await render(<Power />);
    const buttons = [...container.querySelectorAll("button")];
    return { container, buttons, unmount };
}

it("names the missing world when the API refuses to start a server whose config points to no save", async () => {
    const { container, buttons, unmount } = await renderPower("STOPPED", { error_code: "SAVE_NOT_FOUND", save_name: "Nothern <March>" });
    await act(async () => buttons.find((button) => button.textContent === "Start")!.click());
    const alert = container.querySelector("[role=alert]")!.textContent;
    expect(alert).toContain("“Nothern <March>”");
    expect(alert).toContain("Nothing was started or stopped.");
    expect(alert).toContain("saveName");
    await unmount();
});

it("explains a machine taken out of service and offers no power action on it", async () => {
    const { container, buttons, unmount } = await renderPower("HOST_OUT_OF_SERVICE");
    expect(container.textContent).toContain("You don't need to do anything, and your world is safe.");
    expect(buttons.every((button) => button.disabled)).toBe(true);
    await unmount();
});

it("wakes a sleeping server from its Start button and says why when that is refused", async () => {
    const { container, buttons, unmount } = await renderPower("OFFLOADED", { error_code: "NO_CAPACITY" });
    await act(async () => buttons.find((button) => button.textContent === "Start")!.click());
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url)).toEqual([expect.stringMatching(/\/wake$/)]);
    expect(container.querySelector("[role=alert]")!.textContent).toBe(messages["error.NO_CAPACITY"]);
    await unmount();
});
