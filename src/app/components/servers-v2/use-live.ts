import { useCallback, useEffect, useRef, useState } from "react";
import type { V2DisplayStatus, V2ServerMessage, V2ViewerMessage } from "@/app/lib/control-plane-v2/contract";

const MAXIMUM_TEXT_CHARACTERS = 128 * 1_024;
const RECONNECT_MILLISECONDS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** A connection open this long was healthy, so its end starts a fresh backoff. */
const STABLE_MILLISECONDS = 60_000;
/** The API repeats the status every 20 seconds, so a longer silence means the connection is dead. */
const SILENCE_MILLISECONDS = 45_000;
/** Refusals that stay the same until the viewer's access changes. */
const FINAL_REASONS: ReadonlySet<string> = new Set(["FORBIDDEN", "NOT_FOUND", "GONE", "UNAUTHENTICATED"]);

export type LiveState = "connecting" | "open" | "reconnecting" | "refused";
/** What became of a command; `unknown` means the connection dropped before anyone could tell. */
export type CommandOutcome = "sent" | "refused" | "unknown";

/** Appends output, dropping the oldest lines past the limit. */
function appendOutput(text: string, output: string): string {
    const combined = text + output;
    if (combined.length <= MAXIMUM_TEXT_CHARACTERS) return combined;
    const tail = combined.slice(-MAXIMUM_TEXT_CHARACTERS);
    return tail.slice(tail.indexOf("\n") + 1);
}

/** Opens one WebSocket and reports its messages and its end, which a long silence counts as. */
function openSocket(serverGuid: string, onMessage: (message: V2ServerMessage) => void, onEnd: (reason: string) => void) {
    const socket = new WebSocket(`${window.location.origin.replace(/^http/u, "ws")}/api/v2/servers/${serverGuid}/console`);
    const send = (message: V2ViewerMessage) => socket.send(JSON.stringify(message));
    let silence = setTimeout(() => end(""), SILENCE_MILLISECONDS);

    /** Closes the socket and reports it once; a dead connection would not confirm the close for minutes. */
    function end(reason: string) {
        stop();
        onEnd(reason);
    }
    /** Closes the socket without a report. */
    function stop() {
        clearTimeout(silence);
        socket.onmessage = socket.onclose = null;
        socket.close();
    }

    socket.onmessage = ({ data }: MessageEvent<string>) => {
        clearTimeout(silence);
        silence = setTimeout(() => end(""), SILENCE_MILLISECONDS);
        send({ type: "received" });
        onMessage(JSON.parse(data) as V2ServerMessage);
    };
    socket.onclose = ({ reason }) => end(reason);
    return { send, stop, isOpen: () => socket.readyState === WebSocket.OPEN };
}

/** Keeps the server's live connection open, reconnecting with a growing delay unless the API refuses access.
 * `onStatus` and `onRefused` must stay the same function between renders. */
export function useLive(serverGuid: string, onStatus: (status: V2DisplayStatus) => void, onRefused: () => void) {
    const [state, setState] = useState<LiveState>("connecting");
    const [consoleAttached, setConsoleAttached] = useState(false);
    const [text, setText] = useState("");
    const connection = useRef<ReturnType<typeof openSocket> | null>(null);
    const pending = useRef(new Map<string, (outcome: CommandOutcome) => void>());

    useEffect(() => {
        const commands = pending.current;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let failures = 0;

        /** Reports every command still under way as lost. */
        function abandonCommands() {
            commands.forEach((settle) => settle("unknown"));
            commands.clear();
        }

        /** Takes one message apart. */
        function receive(message: V2ServerMessage) {
            if (message.type === "output") return setText((existing) => appendOutput(existing, message.text));
            if (message.type === "command_result") {
                commands.get(message.id)?.(message.outcome.toLowerCase() as CommandOutcome);
                commands.delete(message.id);
                return;
            }
            setState("open");
            setConsoleAttached(message.console_attached);
            onStatus(message.server);
        }

        /** Follows one connection to its end, then schedules the next or stops at a final refusal. */
        function connect() {
            const openedAt = Date.now();
            connection.current = openSocket(serverGuid, receive, (reason) => {
                abandonCommands();
                setConsoleAttached(false);
                if (FINAL_REASONS.has(reason)) {
                    setState("refused");
                    return onRefused();
                }
                setState("reconnecting");
                if (Date.now() - openedAt >= STABLE_MILLISECONDS) failures = 0;
                const delay = RECONNECT_MILLISECONDS[Math.min(failures++, RECONNECT_MILLISECONDS.length - 1)];
                // Spreads the viewers of one outage, so they do not all come back at once.
                timer = setTimeout(connect, delay * (0.75 + Math.random() / 2));
            });
        }

        connect();
        return () => {
            clearTimeout(timer);
            connection.current?.stop();
            abandonCommands();
        };
    }, [onRefused, onStatus, serverGuid]);

    /** Sends one command; it is never sent twice, whatever happens to the connection. */
    const send = useCallback((command: string) => new Promise<CommandOutcome>((resolve) => {
        if (!connection.current?.isOpen()) return resolve("refused");
        const id = crypto.randomUUID();
        pending.current.set(id, resolve);
        connection.current.send({ type: "command", id, text: command });
    }), []);

    return { state, consoleAttached, text, send };
}
