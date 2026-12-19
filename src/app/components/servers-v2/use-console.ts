import { useEffect, useRef, useState } from "react";
import type { V2ConsoleStatus, V2ErrorCode } from "@/app/lib/control-plane-v2/contract";
import { parseError } from "./client";

const MAXIMUM_TEXT_CHARACTERS = 128 * 1_024;
const RECONNECT_MILLISECONDS = [2_000, 5_000, 10_000, 30_000, 60_000];
/** A stream open this long was healthy, so its end starts a fresh backoff. */
const STABLE_MILLISECONDS = 60_000;
/** Refusals that stay the same until the viewer's access changes. */
const FINAL_CODES: ReadonlySet<V2ErrorCode> = new Set<V2ErrorCode>(["FORBIDDEN", "NOT_FOUND", "GONE", "UNAUTHENTICATED"]);

export type ConsoleState = "connecting" | "attached" | "stopped" | "reconnecting" | "refused";

/** Appends output, dropping the oldest lines past the limit. */
function appendOutput(text: string, output: string): string {
    const combined = text + output;
    if (combined.length <= MAXIMUM_TEXT_CHARACTERS) return combined;
    const tail = combined.slice(-MAXIMUM_TEXT_CHARACTERS);
    return tail.slice(tail.indexOf("\n") + 1);
}

/** Reads the relay's stream of one JSON object per line until it ends; blank lines only keep it open. */
async function readFrames(body: ReadableStream<Uint8Array>, onFrame: (frame: { status?: V2ConsoleStatus; output?: string }) => void) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
        pending = lines.pop()!;
        for (const line of lines) if (line) onFrame(JSON.parse(line));
    }
}

/** Keeps one live console stream open while `enabled`, reconnecting with a growing delay unless the API refuses access. */
export function useConsole(serverGuid: string, enabled: boolean) {
    const [state, setState] = useState<ConsoleState>("connecting");
    const [text, setText] = useState("");
    const failures = useRef(0);

    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;

        /** Follows one stream to its end, then schedules the next or stops at a final refusal. */
        async function connect() {
            const openedAt = Date.now();
            let refused = false;
            try {
                const response = await fetch(`/api/v2/servers/${serverGuid}/console`, { cache: "no-store", signal: controller.signal });
                if (!response.ok || !response.body) refused = FINAL_CODES.has(parseError(await response.text()));
                else await readFrames(response.body, ({ status, output }) => {
                    if (controller.signal.aborted) return;
                    if (output) setText((existing) => appendOutput(existing, output));
                    if (status === "ATTACHED") setState("attached");
                    if (status === "STOPPED") setState("stopped");
                    if (status === "RECONNECTING") setState("reconnecting");
                });
            } catch { /* A lost connection reconnects like an ended stream. */ }
            if (controller.signal.aborted) return;
            setState(refused ? "refused" : "reconnecting");
            if (refused) return;
            if (Date.now() - openedAt >= STABLE_MILLISECONDS) failures.current = 0;
            const delay = RECONNECT_MILLISECONDS[Math.min(failures.current++, RECONNECT_MILLISECONDS.length - 1)];
            // Spreads the viewers of one outage, so they do not all come back at once.
            timer = setTimeout(connect, delay * (0.75 + Math.random() / 2));
        }

        failures.current = 0;
        void connect();
        return () => {
            controller.abort();
            clearTimeout(timer);
            setState("connecting");
        };
    }, [enabled, serverGuid]);

    return { state, text };
}
