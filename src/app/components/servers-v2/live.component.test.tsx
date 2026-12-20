import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLive, type RequestResult } from "./use-live";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** The browser's WebSocket, driven by the test. */
class FakeSocket {
    static readonly OPEN = 1;
    static opened: FakeSocket[] = [];
    readyState = 1;
    sent: string[] = [];
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { reason: string }) => void) | null = null;
    constructor(readonly url: string) { FakeSocket.opened.push(this); }
    send(data: string) { this.sent.push(data); }
    close() { this.readyState = 3; }
    say(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
    get requests() { return this.sent.map((data) => JSON.parse(data)).filter(({ type }) => type !== "received"); }
    drop(reason = "") { this.readyState = 3; this.onclose?.({ reason }); }
}

beforeEach(() => { FakeSocket.opened = []; vi.clearAllMocks(); vi.stubGlobal("WebSocket", FakeSocket); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const ATTACHED = { type: "status", console_attached: true, server: { kind: "RUNNING", active_operation: null } };
const onStatus = vi.fn();
const onRefused = vi.fn();

/** Runs the hook in a page and returns its latest state. */
async function openPage() {
    const latest: { current: ReturnType<typeof useLive> } = { current: null! };
    function Page() { latest.current = useLive("server-1", onStatus, onRefused); return null; }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Page />));
    await act(async () => FakeSocket.opened[0].say(ATTACHED));
    return { latest, unmount: () => act(async () => root.unmount()) };
}

it("says it does not know whether a command worked when the connection drops meanwhile, and never sends it again", async () => {
    const { latest, unmount } = await openPage();
    let result: RequestResult | undefined;
    await act(async () => { void latest.current.send({ type: "command", text: "save" }).then((settled) => { result = settled; }); });
    await act(async () => FakeSocket.opened[0].drop());
    expect([result?.outcome, latest.current.state, latest.current.consoleAttached]).toEqual(["UNKNOWN", "reconnecting", false]);

    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await act(async () => FakeSocket.opened[1].say(ATTACHED));
    expect([latest.current.state, latest.current.consoleAttached]).toEqual(["open", true]);
    expect(FakeSocket.opened.map((socket) => socket.requests.length)).toEqual([1, 0]);
    await unmount();
});

/** A result as the API sends it. */
const result = (id: string, outcome: string, command: string | null, output: string, continues = false) => ({ type: "command_result", id, outcome, command, output, continues });

it("shows a typed command with its own answer in one piece, whatever arrives in between", async () => {
    const { latest, unmount } = await openPage();
    const settled: string[] = [];
    await act(async () => { for (const text of ["coop.a", "coop.b"]) void latest.current.send({ type: "command", text }).then(({ outcome }) => settled.push(`${text} ${outcome}`)); });
    const [first, second] = FakeSocket.opened[0].requests;
    await act(async () => {
        const socket = FakeSocket.opened[0];
        socket.say({ type: "output", text: "autosave\n" });
        socket.say(result(second.id, "DONE", "coop.b", "hero 1\n", true));
        socket.say({ type: "output", text: "battle\n" });
        socket.say(result(second.id, "DONE", "coop.b", "hero 2\n"));
        socket.say(result(first.id, "FAILED", "coop.a", "no such hero"));
    });
    expect(settled).toEqual(["coop.b DONE", "coop.a FAILED"]);
    expect(latest.current.entries.map((entry) => [entry.kind === "command" ? entry.command : "", entry.text])).toEqual([
        ["", "autosave\n"], ["coop.b", "hero 1\nhero 2\n"], ["", "battle\n"], ["coop.a", "no such hero"],
    ]);
    await unmount();
});

it("gives a button its result without showing it in the console, and shows what other viewers type", async () => {
    const { latest, unmount } = await openPage();
    let pressed: RequestResult | undefined;
    await act(async () => { void latest.current.send({ type: "set_speed", speed: "PLAY_2X" }).then((settled) => { pressed = settled; }); });
    await act(async () => {
        FakeSocket.opened[0].say(result(FakeSocket.opened[0].requests[0].id, "DONE", null, "Time control set to Play_2x"));
        FakeSocket.opened[0].say(result("someone-else", "DONE", "coop.c", "done"));
    });
    expect(pressed).toEqual({ outcome: "DONE", output: "Time control set to Play_2x" });
    expect(latest.current.entries).toEqual([expect.objectContaining({ command: "coop.c", text: "done" })]);
    await unmount();
});

it("acknowledges every message, so the API can tell a slow page", async () => {
    const { unmount } = await openPage();
    await act(async () => FakeSocket.opened[0].say({ type: "output", text: "one\n" }));
    expect(FakeSocket.opened[0].sent).toEqual(['{"type":"received"}', '{"type":"received"}']);
    await unmount();
});

it("reconnects when the API has been silent for longer than it ever is", async () => {
    const { latest, unmount } = await openPage();
    await act(async () => vi.advanceTimersByTimeAsync(44_000));
    expect(latest.current.state).toBe("open");
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect([latest.current.state, FakeSocket.opened[0].readyState]).toEqual(["reconnecting", 3]);
    await unmount();
});

it("stops reconnecting once the viewer has no access any more", async () => {
    const { latest, unmount } = await openPage();
    await act(async () => FakeSocket.opened[0].drop("FORBIDDEN"));
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect([latest.current.state, FakeSocket.opened.length, onRefused.mock.calls.length]).toEqual(["refused", 1, 1]);
    await unmount();
});
