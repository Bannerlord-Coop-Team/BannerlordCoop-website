"use client";

import { useState } from "react";
import type { ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { followFor, followSettled, type ActionFollow } from "@/app/lib/vps-manager/vps-action-follow";
import type { VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { hostKeysRead } from "./read-definitions";
import { useLivePolling } from "./use-live-polling";
import { useReads } from "./use-reads";

/** A row's accepted action, followed until settled and then latched, so a later state change does not restart it (UI4). */
export type FollowState = { follow: ActionFollow; settled: boolean };

/** Starts following a row's accepted action from the host keys read before it (TRM5); nothing to follow clears the row's follow. */
export type StartFollow = (vps: Vps, action: VpsActionName, baseline: readonly string[] | null) => void;

/** The inventory card's follows and its one live poller (UI4): while any VPS is reinstalling or any follow is unsettled, re-reads
 * the inventory, then the host keys followed reinstalls await, every 30 s for at most 30 minutes. */
export function useInventoryFollows(provider: ProviderStatus, vpsList: readonly Vps[] | undefined, refreshInventory: () => Promise<boolean>) {
    const [follows, setFollows] = useState<ReadonlyMap<string, FollowState>>(() => new Map());
    const awaitingKeys = (vpsList ?? []).filter((vps) => awaitsHostKeys(follows.get(vps.id), vps)).map((vps) => vps.id);
    // Shares each VPS's cache entry with the row's baseline read.
    const hostKeys = useReads(awaitingKeys.map((vpsId) => hostKeysRead(provider, vpsId)));
    const keysOf = new Map(awaitingKeys.map((vpsId, index) => [vpsId, hostKeys.data[index] ?? null]));

    // Latches settled follows during the owner's own render, so its children already see them settled.
    for (const vps of vpsList ?? []) {
        const state = follows.get(vps.id);
        if (state && !state.settled && followSettled(state.follow, vps, keysOf.get(vps.id) ?? null)) setFollows((current) => withFollow(current, vps.id, { ...state, settled: true }));
    }

    const reinstalling = vpsList?.some((vps) => vps.status === "reinstalling") ?? false;
    const { expired } = useLivePolling(reinstalling || [...follows.values()].some((state) => !state.settled), async () => {
        await refreshInventory();
        await hostKeys.refresh();
    });

    // Sets or clears one row's follow; the row calls it once the vendor accepted its action.
    const start: StartFollow = (vps, action, baseline) => {
        const follow = followFor(action, vps, baseline);
        setFollows((current) => withFollow(current, vps.id, follow && { follow, settled: false }));
    };
    return { expired, follows, start };
}

/** Whether a row follows a reinstall that now needs the new host keys to settle (TRM5). */
function awaitsHostKeys(state: FollowState | undefined, vps: Vps): boolean {
    return state !== undefined && !state.settled && state.follow.action === "reinstall" && vps.status === "running";
}

/** The follows with one row's follow set, or removed when it has none. */
function withFollow(follows: ReadonlyMap<string, FollowState>, vpsId: string, state: FollowState | null): ReadonlyMap<string, FollowState> {
    const next = new Map(follows);
    if (state === null) next.delete(vpsId);
    else next.set(vpsId, state);
    return next;
}
