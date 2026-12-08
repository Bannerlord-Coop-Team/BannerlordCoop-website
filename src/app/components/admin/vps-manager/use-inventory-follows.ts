"use client";

import { useState } from "react";
import type { ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import {
    fingerprints, followFor, latchSettled, needsLivePoll, needsReinstallBaseline, vpsIdsAwaitingHostKeys, withFollow, type Follows, type PreparedBaseline,
} from "@/app/lib/vps-manager/vps-action-follow";
import type { VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { hostKeysRead } from "./read-definitions";
import { useLivePolling } from "./use-live-polling";
import { useOnDemandRead, useReads } from "./use-reads";

/** Starts following a row's accepted action from the host keys read before it (TRM5); nothing to follow clears the row's follow. */
export type StartFollow = (vps: Vps, action: VpsActionName, prepared: PreparedBaseline) => void;
/** Reads the host keys a reinstall is followed from before it is sent (TRM5). */
export type PrepareBaseline = (action: VpsActionName) => Promise<PreparedBaseline>;

/** The inventory card's follows and its one live poller (UI4): while any VPS is reinstalling or any follow is unsettled, re-reads
 * the inventory, then the host keys followed reinstalls await, on the live poll, restarted by each started follow. */
export function useInventoryFollows(provider: ProviderStatus, vpsList: readonly Vps[] | undefined, refreshInventory: () => Promise<boolean>) {
    const [follows, setFollows] = useState<Follows>(() => new Map());
    // Counts started follows, so each one starts a new live poll (UI4).
    const [episode, setEpisode] = useState(0);
    const rows = vpsList ?? [];
    const awaitingKeys = vpsIdsAwaitingHostKeys(follows, rows);
    // Shares each VPS's cache entry with the row's baseline read.
    const hostKeys = useReads(awaitingKeys.map((vpsId) => hostKeysRead(provider, vpsId)));
    const hostKeysOf = new Map(awaitingKeys.map((vpsId, index) => [vpsId, hostKeys.data[index] ?? null]));

    // Latches settled follows during the owner's own render, so its children already see them settled.
    const latched = latchSettled(follows, rows, hostKeysOf);
    if (latched !== follows) setFollows(latched);

    const { expired, limitMinutes } = useLivePolling(needsLivePoll(latched, rows), async () => {
        await refreshInventory();
        await hostKeys.refresh();
    }, episode);

    // Sets or clears one row's follow; the row calls it once the vendor accepted its action.
    const start: StartFollow = (vps, action, prepared) => {
        const follow = followFor(action, vps, prepared);
        setFollows((current) => withFollow(current, vps.id, follow));
        if (follow !== null) setEpisode((count) => count + 1);
    };
    return { expired, limitMinutes, follows: latched, start };
}

/** One row's host keys, in the cache entry the card's follow re-reads, and the baseline a reinstall reads before it is sent (TRM5). */
export function useHostKeyBaseline(provider: ProviderStatus, vps: Vps) {
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vps.id), false);

    /** Reads the baseline host keys when the action needs a fresh read, else takes those already cached, so old keys never settle it (TRM5). */
    const prepare: PrepareBaseline = async (action) => {
        if (!needsReinstallBaseline(action, vps)) return { baseline: hostKeys.data ? fingerprints(hostKeys.data) : null };
        const result = await hostKeys.refetch();
        if (result.isError) return { error: result.error.message };
        if (result.data === undefined) return { error: "The host keys were not read." };
        return { baseline: fingerprints(result.data) };
    };

    return { hostKeys: hostKeys.data ?? null, hostKeysError: hostKeys.error, prepare };
}
