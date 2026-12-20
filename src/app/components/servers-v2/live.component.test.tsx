import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLive, type CommandOutcome } from "./use-live";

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
    get commands() { return this.sent.map((data) => JSON.parse(data)).filter(({ type }) => type === "command"); }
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
    let outcome: CommandOutcome | undefined;
    await act(async () => { void latest.current.send("save").then((result) => { outcome = result; }); });
    await act(async () => FakeSocket.opened[0].drop());
    expect([outcome, latest.current.state, latest.current.consoleAttached]).toEqual(["unknown", "reconnecting", false]);

    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await act(async () => FakeSocket.opened[1].say(ATTACHED));
    expect([latest.current.state, latest.current.consoleAttached]).toEqual(["open", true]);
    expect(FakeSocket.opened.map((socket) => socket.commands.length)).toEqual([1, 0]);
    await unmount();
});

it("tells a command its own result while output and other results arrive", async () => {
    const { latest, unmount } = await openPage();
    const outcomes: string[] = [];
    await act(async () => { for (const command of ["first", "second"]) void latest.current.send(command).then((result) => outcomes.push(`${command} ${result}`)); });
    const [first, second] = FakeSocket.opened[0].commands;
    await act(async () => {
        FakeSocket.opened[0].say({ type: "command_result", id: second.id, outcome: "REFUSED" });
        FakeSocket.opened[0].say({ type: "output", text: "autosave\n" });
        FakeSocket.opened[0].say({ type: "command_result", id: first.id, outcome: "SENT" });
    });
    expect(outcomes).toEqual(["second refused", "first sent"]);
    expect(latest.current.text).toBe("autosave\n");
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
