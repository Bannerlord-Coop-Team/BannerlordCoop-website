"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { attemptAction, IntentKeys, type ActionOutcome } from "@/app/lib/vps-manager/actions";
import { LIVE_POLL_LIMIT_MILLISECONDS, LIVE_POLL_MILLISECONDS } from "@/app/lib/vps-manager/vps-lifecycle";

/** One card's action: pending until the API responds and the affected cards are re-read, then its outcome (UI6).
 * `send` gets the intent's key (API4); the card never resends on its own. */
export function useVpsAction<I, R>(send: (intent: I, key: string) => Promise<R>, refetchAffected: () => Promise<void>) {
    const [keys] = useState(() => new IntentKeys());
    const [pending, setPending] = useState(false);
    const [outcome, setOutcome] = useState<ActionOutcome<R> | null>(null);

    /** Sends the intent once, re-reads the affected cards unless it was refused, and returns the outcome. */
    async function run(intent: I): Promise<ActionOutcome<R>> {
        const signature = JSON.stringify(intent);
        setPending(true);
        setOutcome(null);
        const result = await attemptAction(() => send(intent, keys.keyFor(signature)));
        keys.settle(signature, result.kind);
        // After an unknown or uncertain outcome this shows the vendor state before a new attempt is possible (UI6).
        if (result.kind !== "refused") await refetchAffected();
        setOutcome(result);
        setPending(false);
        return result;
    }

    return { run, pending, outcome, clear: () => setOutcome(null) };
}

/** Re-reads live state with `refresh` every 30 s while `active`, stopping after 30 minutes (UI4); `expired` says it gave up. */
export function useLivePolling(active: boolean, refresh: () => Promise<void>): { expired: boolean } {
    const [expired, setExpired] = useState(false);
    const poll = useEffectEvent(() => void refresh());

    useEffect(() => {
        if (!active) return;
        const startedAt = Date.now();
        const timer = setInterval(() => {
            if (Date.now() - startedAt < LIVE_POLL_LIMIT_MILLISECONDS) return poll();
            clearInterval(timer);
            setExpired(true);
        }, LIVE_POLL_MILLISECONDS);
        return () => {
            clearInterval(timer);
            setExpired(false);
        };
    }, [active]);

    return { expired: active && expired };
}
