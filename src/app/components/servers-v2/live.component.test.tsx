import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { FakeSocket } from "./FakeSocket.test-utils";
import { ServerPage } from "./ServerPage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => { FakeSocket.opened = []; vi.stubGlobal("WebSocket", FakeSocket); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const server = { server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", name: "Iron Vale", external_port: 7210, grace_started_at: null, deleted_at: null, crash_notices: [] } as unknown as V2ServerView;
const running: V2DisplayStatus = { kind: "RUNNING", active_operation: null, current_step: null, progress_percent: null, exit_code: null, players: 1, speed: "PLAY_1X", last_operation: null };
const attached = (status: Partial<V2DisplayStatus> = {}) => ({ type: "status", console_attached: true, server: { ...running, ...status } });
/** A result as the API sends it. */
const result = (id: string, outcome: string, command: string | null, output: string, continues = false) => ({ type: "command_result", id, outcome, command, output, continues });

/** Opens the server page with its live connection up; `api` answers the page's other calls. */
async function openPage(api: (path: string) => Response = (path) => Response.json(path === "" ? server : path === "status" ? running : [])) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => api(url.split("/").slice(5).join("/"))));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages, cheats: {} }}><ServerPage server={server} status={running} isOwner initialTab="console" /></LocalizationProvider>));
    const input = container.querySelector("input")!;
    const page = {
        input,
        button: (name: string) => [...container.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name)!,
        text: () => container.textContent!,
        console: () => container.querySelector("[role=region]")!.textContent!,
        alert: () => container.querySelector("[role=alert]")?.textContent,
        say: (...told: object[]) => act(async () => told.forEach((message) => FakeSocket.opened.at(-1)!.say(message))),
        drop: (reason?: string) => act(async () => FakeSocket.opened.at(-1)!.drop(reason)),
        pass: (milliseconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); }),
        click: (name: string) => act(async () => page.button(name).click()),
        type: async (command: string) => {
            await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, command); input.dispatchEvent(new Event("input", { bubbles: true })); });
            await act(async () => input.form!.requestSubmit());
        },
        unmount: () => act(async () => root.unmount()),
    };
    await page.say(attached());
    return page;
}

it("says it does not know whether a command worked when the connection drops meanwhile, and never sends it again", async () => {
    const page = await openPage();
    await page.type("save");
    await page.drop();
    expect(page.alert()).toContain("We don't know whether save worked");
    expect(page.input.value).toBe("");
    expect(page.console()).toContain("Reconnecting to live output…");

    await page.pass(5_000);
    await page.say(attached());
    expect(page.console()).not.toContain("Reconnecting");
    expect(FakeSocket.opened.map((socket) => socket.requests.length)).toEqual([1, 0]);
    await page.unmount();
});

it("puts a command the game never got back into the field", async () => {
    const page = await openPage();
    await page.type("coop.a");
    await page.say(result(FakeSocket.opened[0].requests[0].id, "REFUSED", "coop.a", ""));
    expect([page.input.value, page.alert()]).toEqual(["coop.a", messages["command.REFUSED"]]);
    await page.unmount();
});

it("shows a typed command with its own answer in one piece, whatever arrives in between, also when another viewer typed it", async () => {
    const page = await openPage();
    await page.type("coop.a");
    const { id } = FakeSocket.opened[0].requests[0];
    await page.say(
        { type: "output", text: "autosave\n" }, result("another-viewer", "DONE", "coop.b", "hero 1\n", true),
        { type: "output", text: "battle\n" }, result("another-viewer", "DONE", "coop.b", "hero 2\n"), result(id, "FAILED", "coop.a", "no such hero"));
    expect(page.console()).toBe("autosave\n> coop.bhero 1\nhero 2\nbattle\n> coop.ano such hero");
    await page.unmount();
});

it("changes the campaign speed without a trace in the console, and gives the game's reason when it refuses", async () => {
    const page = await openPage();
    await page.click("Play at double speed");
    await page.say(result(FakeSocket.opened[0].requests[0].id, "DONE", null, "Time control set to Play_2x"), attached({ speed: "PLAY_2X" }));
    expect(FakeSocket.opened[0].requests).toEqual([expect.objectContaining({ type: "set_speed", speed: "PLAY_2X" })]);
    expect(page.button("Play at double speed").getAttribute("aria-pressed")).toBe("true");
    expect(page.console()).not.toContain("Time control");

    await page.click("Pause");
    await page.say(result(FakeSocket.opened[0].requests[1].id, "FAILED", null, "The campaign is still loading."));
    expect(page.alert()).toBe("The campaign is still loading.");
    await page.unmount();
});

it("acknowledges every message, so the API can tell a slow page", async () => {
    const page = await openPage();
    await page.say({ type: "output", text: "one\n" });
    expect(FakeSocket.opened[0].sent).toEqual(['{"type":"received"}', '{"type":"received"}']);
    await page.unmount();
});

it("reconnects when the API has been silent for longer than it ever is", async () => {
    const page = await openPage();
    await page.pass(44_000);
    expect(page.text()).toContain("Ready to join");
    await page.pass(1_000);
    expect([page.text().includes("Reconnecting"), FakeSocket.opened[0].readyState]).toEqual([true, 3]);
    await page.unmount();
});

it("says there is no access and stops reconnecting once it was taken away", async () => {
    const page = await openPage(() => Response.json({ error_code: "FORBIDDEN" }, { status: 403 }));
    await page.drop("FORBIDDEN");
    await page.pass(120_000);
    expect(page.text()).toContain("You cannot open this server");
    expect(FakeSocket.opened.length).toBe(1);
    await page.unmount();
});

it("keeps trying after an expired sign-in, so signing in again in another tab brings the page back", async () => {
    const page = await openPage((path) => path === "status" ? Response.json({ error_code: "UNAUTHENTICATED" }, { status: 401 }) : Response.json(path === "" ? server : []));
    await page.drop("UNAUTHENTICATED");
    await page.pass(16_000);
    expect(page.alert()).toContain("Your sign-in has expired.");
    await page.say(attached());
    expect([page.alert(), page.text().includes("Ready to join")]).toEqual([undefined, true]);
    await page.unmount();
});

it("loads the server again when that failed right after a change", async () => {
    let answer = () => Response.json(server);
    const page = await openPage((path) => path === "" ? answer() : Response.json([]));
    answer = () => new Response(null, { status: 502 });
    await page.say(attached({ kind: "STOPPED" }));
    expect(page.alert()).toContain("cannot be reached");
    answer = () => Response.json({ ...server, name: "Moved server" });
    await page.say(attached({ kind: "STOPPED" }));
    expect(page.text()).toContain("Moved server");
    await page.unmount();
});

it("tells a manager that the server was deleted, although the API only refuses a manager from then on", async () => {
    const page = await openPage(() => Response.json({ error_code: "FORBIDDEN" }, { status: 403 }));
    await page.drop("GONE");
    expect(page.text()).toContain("This server was deleted");
    await page.unmount();
});

it("tells the owner why an installation failed, although the server is gone", async () => {
    const gone = { ...running, kind: "DELETED", last_operation: { kind: "install", finished_at: new Date().toISOString(), failure: "NO_SPACE" } };
    const page = await openPage((path) => Response.json(path === "status" ? gone : path === "" ? { ...server, deleted_at: new Date().toISOString() } : []));
    await page.say(attached({ kind: "BUSY", active_operation: "install" }));
    await page.drop("GONE");
    expect(page.text()).toContain("Installation: failed. There is not enough disk space for it.");
    await page.unmount();
});

it("stops saying that a failed update left the server stopped once it runs again", async () => {
    const page = await openPage();
    const last_operation = { kind: "update", finished_at: new Date().toISOString(), failure: "NO_VERSION_STARTED" } as const;
    await page.say(attached({ kind: "STOPPED", last_operation }));
    expect(page.text()).toContain("so the server is stopped");
    await page.say(attached({ last_operation }));
    expect(page.text()).not.toContain("so the server is stopped");
    await page.unmount();
});
