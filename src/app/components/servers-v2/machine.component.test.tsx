import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2ErrorCode, V2MoveDestination } from "@/app/lib/control-plane-v2/contract";
import { displayStatus, FakeSocket, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

afterEach(() => { vi.unstubAllGlobals(); FakeSocket.opened = []; });

type Answers = { destinations?: V2MoveDestination[]; backedUp?: boolean; refusal?: V2ErrorCode; isMaintainer?: boolean };

/** Opens the Settings tab of a server in the given state; returns what was asked of the API besides reading. */
async function openSettings(kind: V2DisplayStatus["kind"], { destinations = [], backedUp = true, refusal, isMaintainer = false }: Answers = {}) {
    const asked: unknown[] = [];
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        const path = url.split("/").slice(5).join("/");
        if (init.method === "GET") {
            const backups = backedUp ? [{ backup_id: "b1", created_at: "2026-12-22T10:00:00Z", expires_at: null, saves: [] }] : [];
            return Response.json({ "": server, status: displayStatus(kind), backups, move: destinations }[path] ?? {});
        }
        asked.push([path, init.body && JSON.parse(String(init.body))]);
        return refusal ? Response.json({ error_code: refusal }, { status: 409 }) : Response.json({});
    }));
    const page = await render(<ServerPage server={server} status={displayStatus(kind)} isOwner={false} isMaintainer={isMaintainer} initialTab="settings" />);
    await act(async () => FakeSocket.opened.at(-1)!.say({ type: "status", console_attached: false, server: displayStatus(kind) }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const button = (name: string) => [...page.container.querySelectorAll("button")].find(({ textContent }) => textContent === name);
    return { ...page, asked, button, click: (name: string) => act(async () => button(name)!.click()), text: () => page.container.textContent! };
}

it("says what sleep does to players and to the address before the server falls asleep", async () => {
    const page = await openSettings("RUNNING");
    await page.click("Put to sleep");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Iron Vale[^]*disconnected[^]*another port/u));
    expect(page.asked).toEqual([["hibernate", undefined]]);
    await page.unmount();
});

it("offers a sleeping server neither sleep nor a move, and says why", async () => {
    const page = await openSettings("OFFLOADED");
    expect([page.button("Put to sleep")!.disabled, page.button("Move…")!.disabled]).toEqual([true, true]);
    expect(page.text()).toContain("The server sleeps and uses no machine right now.");
    await page.unmount();
});

it("moves the server only to a Region that has a free Slot", async () => {
    const page = await openSettings("RUNNING", { destinations: [{ region_code: "eu", free_slots: 0 }, { region_code: "us", free_slots: 2 }] });
    await page.click("Move…");
    expect([...page.container.querySelectorAll<HTMLOptionElement>("dialog option")].map(({ textContent, disabled }) => [textContent, disabled]))
        .toEqual([["eu · Free places: 0", true], ["us · Free places: 2", false]]);
    await page.click("Move server");
    expect(page.asked).toEqual([["move", { region_code: "us" }]]);
    await page.unmount();
});

it("starts no move while no other machine has room", async () => {
    const page = await openSettings("RUNNING", { destinations: [{ region_code: "eu", free_slots: 0 }] });
    await page.click("Move…");
    expect(page.text()).toContain("No other machine has room for this server right now.");
    expect(page.button("Move server")!.disabled).toBe(true);
    await page.unmount();
});

it("recovers a server whose machine is silent after naming what is lost, and explains a refusal in the first two minutes", async () => {
    const page = await openSettings("HOST_UNREACHABLE", { refusal: "PLACEMENT_CONFLICT" });
    await page.click("Recover on another machine");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/backup of [^]*2026[^]*Everything played after that is lost/u));
    expect(page.asked).toEqual([["recover", undefined]]);
    expect(page.text()).toContain("The machine must have been silent for two minutes");
    await page.unmount();
});

it("offers no recovery without a backup, nor while the machine answers", async () => {
    const silent = await openSettings("HOST_UNREACHABLE", { backedUp: false });
    expect(silent.button("Recover on another machine")).toBeUndefined();
    expect(silent.text()).toContain("This server has no backup yet");
    await silent.unmount();
    const running = await openSettings("RUNNING", { isMaintainer: true });
    expect(running.button("Recover on another machine")).toBeUndefined();
    await running.unmount();
});

it("leaves the recovery from a machine out of service to maintainers", async () => {
    const tenant = await openSettings("HOST_OUT_OF_SERVICE");
    expect(tenant.button("Recover on another machine")).toBeUndefined();
    await tenant.unmount();
    const maintainer = await openSettings("HOST_OUT_OF_SERVICE", { isMaintainer: true });
    expect(maintainer.button("Recover on another machine")).toBeDefined();
    await maintainer.unmount();
});
