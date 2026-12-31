import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, FakeSocket, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

beforeEach(() => { FakeSocket.opened = []; vi.stubGlobal("WebSocket", FakeSocket); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const running = displayStatus("RUNNING", { players: 1, speed: "PLAY_1X" });
const attached = (status: Partial<V2DisplayStatus> = {}) => ({ type: "status", console_attached: true, server: { ...running, ...status } });
/** A result as the API sends it. */
const result = (id: string, outcome: string, command: string | null, output: string, continues = false) => ({ type: "command_result", id, outcome, command, output, continues });

/** An API that gives these replies by path, and an empty list for any other. */
const answers = (replies: Record<string, object>) => (path: string) => Response.json(replies[path] ?? []);

/** Opens the server page with its live connection up; `api` answers the page's other calls. */
async function openLivePage(api: (path: string, method: string) => Response | Promise<Response> = answers({ "": server, status: running }), status = running) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, { method }: { method: string }) => api(url.split("/").slice(5).join("/"), method)));
    const { container, unmount } = await render(<ServerPage server={server} status={status} isOwner initialTab="console" />);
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
        unmount,
    };
    await page.say({ ...attached(), server: status });
    return page;
}

it("says it does not know whether a command worked when the connection drops meanwhile, and never sends it again", async () => {
    const page = await openLivePage();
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
    const page = await openLivePage();
    await page.type("coop.a");
    await page.say(result(FakeSocket.opened[0].requests[0].id, "REFUSED", "coop.a", ""));
    expect([page.input.value, page.alert()]).toEqual(["coop.a", messages["command.REFUSED"]]);
    await page.unmount();
});

it("shows a typed command with its own answer in one piece, whatever arrives in between, also when another viewer typed it", async () => {
    const page = await openLivePage();
    await page.type("coop.a");
    const { id } = FakeSocket.opened[0].requests[0];
    await page.say(
        { type: "output", text: "autosave\n" }, result("another-viewer", "DONE", "coop.b", "hero 1\n", true),
        { type: "output", text: "battle\n" }, result("another-viewer", "DONE", "coop.b", "hero 2\n"), result(id, "FAILED", "coop.a", "no such hero"));
    expect(page.console()).toBe("autosave\n> coop.bhero 1\nhero 2\nbattle\n> coop.ano such hero");
    await page.unmount();
});

it("changes the campaign speed without a trace in the console, and gives the game's reason when it refuses", async () => {
    const page = await openLivePage();
    await page.click("2× Play at double speed");
    await page.say(result(FakeSocket.opened[0].requests[0].id, "DONE", null, "Time control set to Play_2x"), attached({ speed: "PLAY_2X" }));
    expect(FakeSocket.opened[0].requests).toEqual([expect.objectContaining({ type: "set_speed", speed: "PLAY_2X" })]);
    expect(page.button("2× Play at double speed").getAttribute("aria-pressed")).toBe("true");
    expect(page.console()).not.toContain("Time control");

    await page.click("Pause");
    await page.say(result(FakeSocket.opened[0].requests[1].id, "FAILED", null, "The campaign is still loading."));
    expect(page.alert()).toBe("The campaign is still loading.");
    await page.unmount();
});

it("confirms Save without calling it an error, although the game never answers it", async () => {
    const page = await openLivePage();
    await page.click("Save");
    await page.say(result(FakeSocket.opened[0].requests[0].id, "SENT", "save", ""));
    expect([page.alert(), page.text().includes("Sent save. Output appears above.")]).toEqual([undefined, true]);
    await page.unmount();
});

it("drops the oldest lines of a console left open and keeps the newest", async () => {
    const page = await openLivePage();
    await page.say({ type: "output", text: "first line\n" }, result("another-viewer", "DONE", "coop.b", "hero 1"), { type: "output", text: "a line of the game\n".repeat(10_000) + "last line\n" });
    expect(page.console()).toMatch(/^a line of the game\n/u);
    expect(page.console()).toMatch(/last line\n$/u);
    await page.unmount();
});

it("stops warning about the membership soon after it was renewed, although no status tells", async () => {
    let graceStartedAt: string | null = new Date().toISOString();
    const page = await openLivePage((path) => Response.json(path === "" ? { ...server, grace_started_at: graceStartedAt } : []));
    expect(page.alert()).toContain(messages["grace.title"]);
    graceStartedAt = null;
    for (let seconds = 0; seconds <= 60; seconds += 20) {
        await page.pass(20_000);
        await page.say(attached());
    }
    expect(page.alert()).toBeUndefined();
    await page.unmount();
});

it("acknowledges every message, so the API can tell a slow page", async () => {
    const page = await openLivePage();
    await page.say({ type: "output", text: "one\n" });
    expect(FakeSocket.opened[0].sent).toEqual(['{"type":"received"}', '{"type":"received"}']);
    await page.unmount();
});

it("reconnects when the API has been silent for longer than it ever is", async () => {
    const page = await openLivePage();
    await page.pass(44_000);
    expect(page.text()).toContain("Ready to join");
    await page.pass(1_000);
    expect([page.text().includes("Reconnecting"), FakeSocket.opened[0].readyState]).toEqual([true, 3]);
    await page.unmount();
});

it("says there is no access and stops reconnecting once it was taken away", async () => {
    const page = await openLivePage(() => Response.json({ error_code: "FORBIDDEN" }, { status: 403 }));
    await page.drop("FORBIDDEN");
    await page.pass(120_000);
    expect(page.text()).toContain("You cannot open this server");
    expect(FakeSocket.opened.length).toBe(1);
    await page.unmount();
});

it("keeps trying after an expired sign-in, so signing in again in another tab brings the page back", async () => {
    const page = await openLivePage((path) => path === "status" ? Response.json({ error_code: "UNAUTHENTICATED" }, { status: 401 }) : Response.json(path === "" ? server : []));
    await page.drop("UNAUTHENTICATED");
    await page.pass(16_000);
    expect(page.alert()).toContain("Your sign-in has expired.");
    await page.say(attached());
    expect([page.alert(), page.text().includes("Ready to join")]).toEqual([undefined, true]);
    await page.unmount();
});

it("loads the server again when that failed right after a change", async () => {
    let answer = () => Response.json(server);
    const page = await openLivePage((path) => path === "" ? answer() : Response.json([]));
    answer = () => new Response(null, { status: 502 });
    await page.say(attached({ kind: "STOPPED" }));
    expect(page.alert()).toContain("cannot be reached");
    answer = () => Response.json({ ...server, name: "Moved server" });
    await page.say(attached({ kind: "STOPPED" }));
    expect(page.text()).toContain("Moved server");
    await page.unmount();
});

it("tells a manager that the server was deleted, although the API only refuses a manager from then on", async () => {
    const page = await openLivePage(() => Response.json({ error_code: "FORBIDDEN" }, { status: 403 }));
    await page.drop("GONE");
    expect(page.text()).toContain("This server was deleted");
    await page.unmount();
});

it("tells the owner why an installation failed, although the server is gone", async () => {
    const gone = { ...running, kind: "DELETED", last_operation: { kind: "install", finished_at: new Date().toISOString(), failure: "NO_SPACE" } };
    const page = await openLivePage(answers({ "": { ...server, deleted_at: new Date().toISOString() }, status: gone }));
    await page.say(attached({ kind: "BUSY", active_operation: "install" }));
    await page.drop("GONE");
    expect(page.text()).toContain("Installation: failed. There is not enough disk space for it.");
    await page.unmount();
});

it("stops saying that a failed update left the server stopped once it runs again", async () => {
    const page = await openLivePage();
    const last_operation = { kind: "update", finished_at: new Date().toISOString(), failure: "NO_VERSION_STARTED" } as const;
    await page.say(attached({ kind: "STOPPED", last_operation }));
    expect(page.text()).toContain("so the server is stopped");
    await page.say(attached({ last_operation }));
    expect(page.text()).not.toContain("so the server is stopped");
    await page.unmount();
});

it("follows a wake-up from the Start button to a running game", async () => {
    const waking = displayStatus("BUSY", { active_operation: "wake", progress_percent: 40 });
    const page = await openLivePage(answers({ "": server, status: waking }), displayStatus("OFFLOADED"));
    await page.click("Start");
    expect(page.text()).toContain("Wake-up40%");
    expect(page.button("Send")).toBeUndefined();
    await page.say(attached());
    expect(page.button("Send")).toBeDefined();
    await page.unmount();
});

it("still says why a restart failed when the failed restart changed the server", async () => {
    const page = await openLivePage((path, method) => method === "POST" ? Response.json({ error_code: "RUNTIME_FAILURE" }, { status: 500 }) : answers({ "": server, status: displayStatus("EXITED") })(path));
    vi.stubGlobal("confirm", () => true);
    await page.click("Restart");
    expect(page.text()).toContain("Crashed");
    expect(page.alert()).toBe(messages["error.RUNTIME_FAILURE"]);
    await page.unmount();
});

it("believes the live connection over a slower answer from before", async () => {
    let answerStatus: (reply: Response) => void = () => {};
    const slow = new Promise<Response>((resolve) => { answerStatus = resolve; });
    const page = await openLivePage((path) => path === "status" ? slow : answers({ "": server })(path));
    await page.drop();
    await page.pass(5_000);
    await page.say(attached({ kind: "STOPPED" }));
    await act(async () => answerStatus(new Response(null, { status: 502 })));
    expect([page.alert(), page.text().includes("Stopped")]).toEqual([undefined, true]);
    await page.unmount();
});

it("stops saying that the server was stopped once someone starts it", async () => {
    const page = await openLivePage(answers({ "": server, status: displayStatus("STOPPED") }));
    vi.stubGlobal("confirm", () => true);
    await page.click("Stop");
    expect(page.text()).toContain(messages["power.stopDone"]);
    await page.say(attached());
    expect(page.text()).not.toContain(messages["power.stopDone"]);
    await page.unmount();
});

it("keeps what the newest load said when an older one answers after it", async () => {
    let answerFirst: (reply: Response) => void = () => {};
    const replies = [new Promise<Response>((resolve) => { answerFirst = resolve; }), Promise.resolve(Response.json({ ...server, name: "New name" }))];
    const page = await openLivePage((path) => path === "" ? replies.shift()! : Response.json([]));
    await page.say(attached({ kind: "STOPPED" }));
    await act(async () => answerFirst(Response.json({ ...server, name: "Old name" })));
    expect(page.text()).toContain("New name");
    await page.unmount();
});

it("takes commands while a running server is backed up", async () => {
    const page = await openLivePage();
    await page.say(attached({ kind: "BUSY", active_operation: "backup", players: null, speed: null }));
    await page.type("coop.a");
    expect(FakeSocket.opened[0].requests).toEqual([expect.objectContaining({ type: "command", text: "coop.a" })]);
    await page.unmount();
});

it("says in the box of a command that the game did not answer it", async () => {
    const page = await openLivePage();
    await page.say(result("another-viewer", "UNKNOWN", "coop.b", ""));
    expect(page.console()).toContain(`> coop.b${messages["command.noAnswer"]}`);
    await page.unmount();
});

it("takes a refusal for a passing reason away once that is over", async () => {
    const page = await openLivePage((path, method) => method === "POST" ? Response.json({ error_code: "BUSY" }, { status: 409 }) : answers({ "": server, status: running })(path));
    vi.stubGlobal("confirm", () => true);
    await page.click("Restart");
    await page.pass(5_000);
    await page.say(attached());
    expect(page.alert()).toBe(messages["error.BUSY"]);
    await page.pass(6_000);
    await page.say(attached());
    expect(page.alert()).toBeUndefined();
    await page.unmount();
});

it("shows what the server uses of its own limits, and never a number for what is unknown", async () => {
    const page = await openLivePage();
    const [memory, disk] = [{ used: 697 * 1_048_576, limit: 3 * 1_073_741_824 }, { used: 12.6 * 1_048_576, limit: 8.97 * 1_073_741_824 }];
    expect(page.text()).toContain("CPU—Memory—Disk—Measuring…");

    await page.say({ type: "usage", cpu: null, memory, disk });
    expect(page.text()).toContain("CPU—Memory697 MB / 3 GBDisk12.6 MB / 9 GBMeasuring…");
    await page.say({ type: "usage", cpu: { used: 0.826, limit: 1.5 }, memory, disk });
    expect(page.text()).toContain("CPU0.83 / 1.5 vCPUMemory697 MB / 3 GBDisk12.6 MB / 9 GB");
    expect(page.text()).not.toContain("Measuring…");

    await page.say(attached(displayStatus("STOPPED")), { type: "usage", cpu: null, memory: null, disk });
    expect(page.text()).toContain("CPU—Memory—Disk12.6 MB / 9 GB" + messages["resources.stopped"]);

    await page.say(attached(displayStatus("OFFLOADED")), { type: "usage", cpu: null, memory: null, disk: null });
    expect(page.text()).toContain("CPU—Memory—Disk—" + messages["resources.sleeping"]);

    await page.say(attached(), { type: "usage", cpu: { used: 1, limit: 1.5 }, memory, disk });
    await page.drop();
    expect(page.text()).toContain("CPU—Memory—Disk—" + messages["resources.unknown"]);
    await page.unmount();
});

it("saves the log of a crashed server as a file, and says why when it cannot be read", async () => {
    let log = () => Response.json({ text: "2026-12-22T17:35:17Z Unhandled exception\n" });
    const crashed = displayStatus("EXITED");
    const saved: { name: string; content: Blob }[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (content: Blob) => { saved.push({ name: "", content }); return "blob:log"; }, revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.at(-1)!.name = this.download; });
    const page = await openLivePage((path) => path === "log" ? log() : answers({ "": server, status: crashed })(path), crashed);

    await page.click("Download log");
    expect(saved.map(({ name, content }) => [name.replace(/\d/gu, "0"), content.size])).toEqual([["Iron Vale-log-0000-00-00T00-00.txt", 41]]);

    log = () => Response.json({ error_code: "HOST_UNREACHABLE" }, { status: 503 });
    await page.click("Download log");
    expect(page.alert()).toBe(messages["error.HOST_UNREACHABLE"]);
    expect(saved).toHaveLength(1);

    await page.say({ ...attached(displayStatus("HOST_UNREACHABLE")), console_attached: false });
    expect(page.button("Download log").disabled).toBe(true);
    click.mockRestore();
    await page.unmount();
});
