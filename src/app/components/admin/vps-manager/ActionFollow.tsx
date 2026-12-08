"use client";

import { useCallback, useEffect, useState } from "react";
import type { HostKeys, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { fingerprints, followFor, followSettled, needsReinstallBaseline, type ActionFollow } from "@/app/lib/vps-manager/vps-action-follow";
import type { VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { HostKeyList } from "./presentation";
import { hostKeysRead } from "./read-definitions";
import { useLivePolling } from "./use-live-polling";
import { useOnDemandRead, useRefreshReads } from "./use-reads";

type FollowState = { follow: ActionFollow; settled: boolean };

/** Tells the card that a row follows an unsettled action and whether it awaits a reinstall's new host keys; null once it stops. */
export type FollowReport = (vpsId: string, awaitingKeys: boolean | null) => void;

/** The inventory card's one live poller (UI4): while any VPS is reinstalling or any row follows an unsettled action, re-reads
 * the inventory, then the host keys followed reinstalls await, every 30 s for at most 30 minutes. */
export function useInventoryLive(provider: ProviderStatus, vpsList: readonly Vps[] | undefined, refreshInventory: () => Promise<boolean>) {
    // Each row following an unsettled action, and whether it awaits new host keys.
    const [follows, setFollows] = useState<ReadonlyMap<string, boolean>>(() => new Map());
    const refreshHostKeys = useRefreshReads([...follows].filter(([, awaitingKeys]) => awaitingKeys).map(([vpsId]) => hostKeysRead(provider, vpsId)));
    const reinstalling = vpsList?.some((vps) => vps.status === "reinstalling") ?? false;
    const { expired } = useLivePolling(reinstalling || follows.size > 0, async () => {
        await refreshInventory();
        await refreshHostKeys();
    });
    // Stable, so a row's report effect re-runs only when what it follows changes.
    const report = useCallback<FollowReport>((vpsId, awaitingKeys) => setFollows((current) => withReport(current, vpsId, awaitingKeys)), []);
    return { expired, report };
}

/** The follows with one row's report applied. */
function withReport(follows: ReadonlyMap<string, boolean>, vpsId: string, awaitingKeys: boolean | null): ReadonlyMap<string, boolean> {
    const next = new Map(follows);
    if (awaitingKeys === null) next.delete(vpsId);
    else next.set(vpsId, awaitingKeys);
    return next;
}

/** Follows one row's accepted action to its settled state (UI4), reported to the card's poller, and latches once settled;
 * a reinstall settles at host keys that differ from the baseline read before it (TRM5). */
export function useActionFollow({ provider, vps, report }: { provider: ProviderStatus; vps: Vps; report: FollowReport }) {
    const [state, setState] = useState<FollowState | null>(null);
    const following = state !== null && !state.settled;
    const awaitingKeys = following && state.follow.action === "reinstall" && vps.status === "running";
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vps.id), awaitingKeys);

    // Keeps the card re-reading while this row follows an unsettled action.
    useEffect(() => {
        if (!following) return;
        report(vps.id, awaitingKeys);
        return () => report(vps.id, null);
    }, [following, awaitingKeys, report, vps.id]);

    // Latches a settled follow during render, so a later state change does not restart it.
    if (following && followSettled(state.follow, vps, hostKeys.data ?? null)) setState({ ...state, settled: true });

    /** Reads the baseline host keys when the action needs them (TRM5): the baseline (null when none is needed), or why the read failed. */
    async function prepare(action: VpsActionName): Promise<{ baseline: readonly string[] | null } | { error: string }> {
        if (!needsReinstallBaseline(action, vps)) return { baseline: null };
        const result = await hostKeys.refetch();
        if (result.isError) return { error: result.error.message };
        if (result.data === undefined) return { error: "The host keys were not read." };
        return { baseline: fingerprints(result.data) };
    }

    /** Starts following an accepted action from its baseline, or clears the follow when it has nothing to follow. */
    function start(action: VpsActionName, baseline: readonly string[] | null) {
        const follow = followFor(action, vps, baseline);
        setState(follow === null ? null : { follow, settled: false });
    }

    return { state, hostKeys: hostKeys.data ?? null, hostKeysError: hostKeys.error, prepare, start };
}

/** A followed action's progress (UI4): in progress, or finished (a reinstall with its new host keys); the card says when it stops re-reading. */
export function FollowStatus({ follow, status }: { follow: ReturnType<typeof useActionFollow>; status: Vps["status"] }) {
    const { state, hostKeys, hostKeysError } = follow;
    if (state === null) return null;
    if (state.settled) return <SettledStatus reinstall={state.follow.action === "reinstall"} hostKeys={hostKeys} status={status} />;
    return (
        <>
            <p role="status" className="text-xs text-foreground-muted">In progress: the VPS is {status}.</p>
            {hostKeysError && <p role="alert" className="text-xs text-amber-300">The host keys could not be read ({hostKeysError.message}).</p>}
        </>
    );
}

/** A settled follow: a reinstall with its new host keys, marked unverified (TRM5, ORD5), else the state it reached. */
function SettledStatus({ reinstall, hostKeys, status }: { reinstall: boolean; hostKeys: HostKeys | null; status: Vps["status"] }) {
    if (!reinstall || hostKeys === null) return <p role="status" className="text-xs text-emerald-300">Finished: the VPS is {status}.</p>;
    return <div role="status" className="text-xs text-emerald-300">Reinstalled. New host keys: <HostKeyList hostKeys={hostKeys} /></div>;
}
