"use client";

import { useRef, useState } from "react";
import type { HostKeys, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { fingerprints, followFor, followSettled, needsReinstallBaseline, type ActionFollow, type VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { HostKeyList } from "./presentation";
import { hostKeysRead } from "./read-definitions";
import { LIVE_POLL_TEXT, useLivePolling } from "./use-live-polling";
import { useOnDemandRead } from "./use-reads";

type FollowState = { follow: ActionFollow; settled: boolean };

/** Follows one row's accepted action to its settled state (UI4) from the baseline read before it (TRM5): re-reads the
 * inventory, and for a reinstall the host keys, every 30 s for at most 30 minutes, and latches once settled. */
export function useActionFollow({ provider, vps, refreshInventory }: { provider: ProviderStatus; vps: Vps; refreshInventory: () => Promise<boolean> }) {
    const [state, setState] = useState<FollowState | null>(null);
    // The host-key fingerprints read before a reinstall of a running VPS; null when the action needs none.
    const baseline = useRef<readonly string[] | null>(null);
    const following = state !== null && !state.settled;
    const awaitingReinstallKeys = following && state.follow.action === "reinstall" && vps.status === "running";
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vps.id), awaitingReinstallKeys);
    const { expired } = useLivePolling(following, async () => {
        await refreshInventory();
        if (awaitingReinstallKeys) await hostKeys.refetch();
    });

    // Latches a settled follow during render, so a later state change does not restart it.
    if (following && followSettled(state.follow, vps, hostKeys.data ?? null)) setState({ ...state, settled: true });

    /** Reads the baseline host keys when the action needs them (TRM5); returns why that read failed, else null. */
    async function prepare(action: VpsActionName): Promise<string | null> {
        baseline.current = null;
        if (!needsReinstallBaseline(action, vps)) return null;
        const result = await hostKeys.refetch();
        if (result.isError) return result.error.message;
        if (result.data === undefined) return "The host keys were not read.";
        baseline.current = fingerprints(result.data);
        return null;
    }

    /** Starts following an accepted action from the prepared baseline, or clears the follow when it has nothing to follow. */
    function start(action: VpsActionName) {
        const follow = followFor(action, vps, baseline.current);
        if (follow === null) {
            setState(null);
            return;
        }
        setState({ follow, settled: false });
    }

    return { state, expired, hostKeys: hostKeys.data ?? null, hostKeysError: hostKeys.error, prepare, start };
}

/** A followed action's progress (UI4): checking, finished (a reinstall with its new host keys), or given up after 30 minutes. */
export function FollowStatus({ follow, status }: { follow: ReturnType<typeof useActionFollow>; status: Vps["status"] }) {
    const { state, expired, hostKeys, hostKeysError } = follow;
    if (state === null) return null;
    if (state.settled) return <SettledStatus reinstall={state.follow.action === "reinstall"} hostKeys={hostKeys} status={status} />;
    if (expired) return <p role="alert" className="text-xs text-amber-300">Stopped checking after {LIVE_POLL_TEXT.limit}; the last state read is {status}.</p>;
    return (
        <>
            <p role="status" className="text-xs text-foreground-muted">In progress: the VPS is {status}; re-reading {LIVE_POLL_TEXT.every}.</p>
            {hostKeysError && <p role="alert" className="text-xs text-amber-300">The host keys could not be read ({hostKeysError.message}); still re-reading.</p>}
        </>
    );
}

/** A settled follow: a reinstall with its new host keys, marked unverified (TRM5, ORD5), else the state it reached. */
function SettledStatus({ reinstall, hostKeys, status }: { reinstall: boolean; hostKeys: HostKeys | null; status: Vps["status"] }) {
    if (!reinstall || hostKeys === null) return <p role="status" className="text-xs text-emerald-300">Finished: the VPS is {status}.</p>;
    return <div role="status" className="text-xs text-emerald-300">Reinstalled. New host keys: <HostKeyList hostKeys={hostKeys} /></div>;
}
