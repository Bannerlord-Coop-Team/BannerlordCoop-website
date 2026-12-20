import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useConsole, type CommandOutcome } from "./use-console";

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
    say(data: string) { this.onmessage?.({ data }); }
    drop(reason = "") { this.readyState = 3; this.onclose?.({ reason }); }
}

beforeEach(() => { FakeSocket.opened = []; vi.stubGlobal("WebSocket", FakeSocket); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Runs the hook in a page and returns its latest state. */
async function openConsole() {
    const latest: { current: ReturnType<typeof useConsole> } = { current: null! };
    function Page() { latest.current = useConsole("server-1", true); return null; }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Page />));
    await act(async () => FakeSocket.opened[0].say('{"status":"ATTACHED"}'));
    return { latest, unmount: () => act(async () => root.unmount()) };
}

it("says it does not know whether a command worked when the connection drops meanwhile, and never sends it again", async () => {
    const { latest, unmount } = await openConsole();
    let outcome: CommandOutcome | undefined;
    await act(async () => { void latest.current.send("save").then((result) => { outcome = result; }); });
    await act(async () => FakeSocket.opened[0].drop());
    expect([outcome, latest.current.state]).toEqual(["unknown", "reconnecting"]);

    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await act(async () => FakeSocket.opened[1].say('{"status":"ATTACHED"}'));
    expect(latest.current.state).toBe("attached");
    expect(FakeSocket.opened.map((socket) => socket.sent)).toEqual([["save"], []]);
    await unmount();
});

it("stops reconnecting once the viewer has no access any more", async () => {
    const { latest, unmount } = await openConsole();
    await act(async () => FakeSocket.opened[0].drop("FORBIDDEN"));
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect([latest.current.state, FakeSocket.opened.length]).toEqual(["refused", 1]);
    await unmount();
});
