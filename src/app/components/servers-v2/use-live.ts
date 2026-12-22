import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { isFinalCode, type V2CommandOutcome, type V2DisplayStatus, type V2ErrorCode, type V2GameRequest, type V2ServerMessage, type V2Usage, type V2ViewerMessage } from "@/app/lib/control-plane-v2/contract";
import { addAnswer, addOutput, type TranscriptEntry } from "./transcript";

const RECONNECT_MILLISECONDS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** A connection open this long was healthy, so its end starts a fresh backoff. */
const STABLE_MILLISECONDS = 60_000;
/** The API repeats the status every 20 seconds, so a longer silence means the connection is dead. */
const SILENCE_MILLISECONDS = 45_000;

export type LiveState = "connecting" | "open" | "reconnecting" | "refused";
/** What became of a request, with the game's own words if it gave any. */
export type RequestResult = { outcome: V2CommandOutcome; output: string };

/** Opens one WebSocket, reports its messages and its end, which a long silence counts as, and answers what is asked over it. */
function openSocket(serverGuid: string, onMessage: (message: V2ServerMessage) => void, onEnd: (reason: string) => void) {
    const socket = new WebSocket(`${window.location.origin.replace(/^http/u, "ws")}/api/v2/servers/${serverGuid}/console`);
    const send = (message: V2ViewerMessage) => socket.send(JSON.stringify(message));
    const requests = new Map<string, (result: RequestResult) => void>();
    let silence = setTimeout(() => end(""), SILENCE_MILLISECONDS);

    /** Closes the socket and reports it once; a dead connection would not confirm the close for minutes. */
    function end(reason: string) {
        stop();
        onEnd(reason);
    }
    /** Closes the socket without a report; a request still under way may or may not have reached the game. */
    function stop() {
        clearTimeout(silence);
        socket.onmessage = socket.onclose = null;
        socket.close();
        requests.forEach((settle) => settle({ outcome: "UNKNOWN", output: "" }));
    }
    /** Asks something of the game; it is never sent twice, whatever happens to the connection. */
    function ask(request: V2GameRequest) {
        return new Promise<RequestResult>((resolve) => {
            if (socket.readyState !== WebSocket.OPEN) return resolve({ outcome: "REFUSED", output: "" });
            const id = crypto.randomUUID();
            requests.set(id, resolve);
            send({ ...request, id });
        });
    }

    socket.onmessage = ({ data }: MessageEvent<string>) => {
        clearTimeout(silence);
        silence = setTimeout(() => end(""), SILENCE_MILLISECONDS);
        send({ type: "received" });
        const message = JSON.parse(data) as V2ServerMessage;
        onMessage(message);
        if (message.type !== "command_result" || message.continues) return;
        requests.get(message.id)?.({ outcome: message.outcome, output: message.output ?? "" });
        requests.delete(message.id);
    };
    socket.onclose = ({ reason }) => end(reason);
    return { ask, stop };
}

/** Keeps the server's live connection open, reconnecting with a growing delay unless the API refuses access.
 * `onEnd` gets that refusal, or null for any other end. */
export function useLive(serverGuid: string, onStatus: (status: V2DisplayStatus) => void, onEnd: (refusal: V2ErrorCode | null) => void) {
    const [state, setState] = useState<LiveState>("connecting");
    const [consoleAttached, setConsoleAttached] = useState(false);
    const [entries, setEntries] = useState<readonly TranscriptEntry[]>([]);
    /** Null until the API tells, so also without a connection. */
    const [usage, setUsage] = useState<V2Usage | null>(null);
    const tellStatus = useEffectEvent(onStatus);
    const tellEnd = useEffectEvent(onEnd);
    const connection = useRef<ReturnType<typeof openSocket> | null>(null);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let failures = 0;

        /** Shows what one message says. */
        function receive(message: V2ServerMessage) {
            if (message.type === "usage") return setUsage(message);
            if (message.type === "output") return setEntries((existing) => addOutput(existing, message.text));
            if (message.type === "command_result") return setEntries((existing) => addAnswer(existing, message));
            setState("open");
            setConsoleAttached(message.console_attached);
            tellStatus(message.server);
        }

        /** Follows one connection to its end, then schedules the next or stops at a final refusal. */
        function connect() {
            const openedAt = Date.now();
            connection.current = openSocket(serverGuid, receive, (reason) => {
                setConsoleAttached(false);
                setUsage(null);
                const refusal = isFinalCode(reason) ? reason : null;
                tellEnd(refusal);
                if (refusal !== null) return setState("refused");
                setState("reconnecting");
                if (Date.now() - openedAt >= STABLE_MILLISECONDS) failures = 0;
                const delay = RECONNECT_MILLISECONDS[Math.min(failures, RECONNECT_MILLISECONDS.length - 1)];
                failures += 1;
                // Spreads the viewers of one outage, so they do not all come back at once.
                timer = setTimeout(connect, delay * (0.75 + Math.random() / 2));
            });
        }

        connect();
        return () => {
            clearTimeout(timer);
            connection.current?.stop();
        };
    }, [serverGuid]);

    /** Asks something of the game over the connection of the moment. */
    const send = useCallback((request: V2GameRequest) => connection.current!.ask(request), []);

    return { state, consoleAttached, entries, usage, send };
}
