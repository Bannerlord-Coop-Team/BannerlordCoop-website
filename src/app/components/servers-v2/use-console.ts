import { useCallback, useEffect, useRef, useState } from "react";
import type { V2ConsoleStatus } from "@/app/lib/control-plane-v2/contract";

const MAXIMUM_TEXT_CHARACTERS = 128 * 1_024;
const RECONNECT_MILLISECONDS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** A connection open this long was healthy, so its end starts a fresh backoff. */
const STABLE_MILLISECONDS = 60_000;
/** Refusals that stay the same until the viewer's access changes. */
const FINAL_REASONS: ReadonlySet<string> = new Set(["FORBIDDEN", "NOT_FOUND", "GONE", "UNAUTHENTICATED"]);
/** The API reports only refused commands, so silence for this long after sending means accepted. */
const REFUSAL_WINDOW_MILLISECONDS = 1_500;

export type ConsoleState = "connecting" | "attached" | "stopped" | "reconnecting" | "refused";
/** What became of a command; `unknown` means the connection dropped before anyone could tell. */
export type CommandOutcome = "sent" | "refused" | "unknown";

const STATES: Partial<Record<V2ConsoleStatus, ConsoleState>> = { ATTACHED: "attached", STOPPED: "stopped", RECONNECTING: "reconnecting" };

/** Appends output, dropping the oldest lines past the limit. */
function appendOutput(text: string, output: string): string {
    const combined = text + output;
    if (combined.length <= MAXIMUM_TEXT_CHARACTERS) return combined;
    const tail = combined.slice(-MAXIMUM_TEXT_CHARACTERS);
    return tail.slice(tail.indexOf("\n") + 1);
}

/** Keeps the live console connected while `enabled`, reconnecting with a growing delay unless the API refuses access. */
export function useConsole(serverGuid: string, enabled: boolean) {
    const [state, setState] = useState<ConsoleState>("connecting");
    const [text, setText] = useState("");
    const connection = useRef<WebSocket | null>(null);
    const settle = useRef<((outcome: CommandOutcome) => void) | null>(null);

    useEffect(() => {
        if (!enabled) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let failures = 0;

        /** Follows one connection to its end, then schedules the next or stops at a final refusal. */
        function connect() {
            const socket = new WebSocket(`${window.location.origin.replace(/^http/u, "ws")}/api/v2/servers/${serverGuid}/console`);
            const decoder = new TextDecoder();
            const openedAt = Date.now();
            socket.binaryType = "arraybuffer";
            connection.current = socket;
            socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
                if (typeof data !== "string") return setText((existing) => appendOutput(existing, decoder.decode(data, { stream: true })));
                const { status } = JSON.parse(data) as { status: V2ConsoleStatus };
                if (status === "STDIN_REJECTED" || status === "STDIN_NOT_DELIVERED") settle.current?.("refused");
                setState((current) => STATES[status] ?? current);
            };
            socket.onclose = ({ reason }) => {
                settle.current?.("unknown");
                if (FINAL_REASONS.has(reason)) return setState("refused");
                setState("reconnecting");
                if (Date.now() - openedAt >= STABLE_MILLISECONDS) failures = 0;
                const delay = RECONNECT_MILLISECONDS[Math.min(failures++, RECONNECT_MILLISECONDS.length - 1)];
                // Spreads the viewers of one outage, so they do not all come back at once.
                timer = setTimeout(connect, delay * (0.75 + Math.random() / 2));
            };
        }

        connect();
        return () => {
            clearTimeout(timer);
            connection.current!.onclose = null;
            connection.current!.close();
            settle.current?.("unknown");
            setState("connecting");
        };
    }, [enabled, serverGuid]);

    /** Sends one command over the open connection; it is never sent twice, whatever happens to the connection. */
    const send = useCallback((command: string) => new Promise<CommandOutcome>((resolve) => {
        if (connection.current?.readyState !== WebSocket.OPEN) return resolve("refused");
        const timer = setTimeout(() => settle.current?.("sent"), REFUSAL_WINDOW_MILLISECONDS);
        settle.current = (outcome) => {
            clearTimeout(timer);
            settle.current = null;
            resolve(outcome);
        };
        connection.current.send(command);
    }), []);

    return { state, text, send };
}
