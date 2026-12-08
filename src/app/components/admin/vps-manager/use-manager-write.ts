"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { attemptWrite, IntentKeys, type WriteOutcome } from "@/app/lib/vps-manager/manager-write";

/** How the last attempt ended: its intent, its outcome, and whether the affected cards were re-read successfully after it. */
export type LastWrite<I, R> = { intent: I; outcome: WriteOutcome<R>; reread: boolean };

/** One card's write: pending until the API responds and the affected cards are re-read, then its intent, outcome and re-read (UI6).
 * `send` gets the intent's key (API4); the card never resends on its own. */
export function useManagerWrite<I, R>(send: (intent: I, key: string) => Promise<R>, refetchAffected: () => Promise<boolean>) {
    const [keys] = useState(() => new IntentKeys());
    const mutation = useMutation({
        // Sends the intent once and re-reads the affected cards after any response, refusal included.
        mutationFn: async (intent: I): Promise<LastWrite<I, R>> => {
            const signature = JSON.stringify(intent);
            const outcome = await attemptWrite(() => send(intent, keys.keyFor(signature)));
            keys.settle(signature, outcome.kind);
            // After an unknown or uncertain outcome this shows the vendor state before a new attempt is possible (UI6).
            return { intent, outcome, reread: await refetchAffected() };
        },
    });
    return { run: mutation.mutateAsync, pending: mutation.isPending, last: mutation.data ?? null };
}
