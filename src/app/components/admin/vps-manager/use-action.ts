"use client";

import { useState } from "react";
import { attemptAction, IntentKeys, type ActionOutcome } from "@/app/lib/vps-manager/actions";

/** How the last attempt ended: its intent, its outcome, and whether the affected cards were re-read successfully after it. */
export type LastAction<I, R> = { intent: I; outcome: ActionOutcome<R>; reread: boolean };

/** One card's action: pending until the API responds and the affected cards are re-read, then its outcome (UI6).
 * `send` gets the intent's key (API4); the card never resends on its own. */
export function useVpsAction<I, R>(send: (intent: I, key: string) => Promise<R>, refetchAffected: () => Promise<boolean>) {
    const [keys] = useState(() => new IntentKeys());
    const [pending, setPending] = useState(false);
    const [last, setLast] = useState<LastAction<I, R> | null>(null);

    /** Sends the intent once, re-reads the affected cards unless it was refused, and returns the outcome. */
    async function run(intent: I): Promise<ActionOutcome<R>> {
        const signature = JSON.stringify(intent);
        setPending(true);
        setLast(null);
        const outcome = await attemptAction(() => send(intent, keys.keyFor(signature)));
        keys.settle(signature, outcome.kind);
        const reread = await rereadAfter(outcome);
        setLast({ intent, outcome, reread });
        setPending(false);
        return outcome;
    }

    /** Re-reads the affected cards unless the action was refused, which changed nothing; after an unknown or uncertain
     * outcome this shows the vendor state before a new attempt is possible (UI6). */
    async function rereadAfter(outcome: ActionOutcome<R>): Promise<boolean> {
        if (outcome.kind === "refused") return false;
        return refetchAffected();
    }

    return { run, pending, last };
}
