"use client";

import { useState } from "react";
import type { HostKeys, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { fingerprints, followFor, followSettled, type ActionFollow, type VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { hostKeysRead } from "./read-definitions";
import { LIVE_POLL_TEXT, useLivePolling } from "./use-live-polling";
import { useOnDemandRead } from "./use-reads";

type FollowState = { follow: ActionFollow; settled: boolean };
/** The host keys read before a reinstall (null when the VPS was not running), or why that read failed. */
export type Baseline = { fingerprints: string[] | null } | { error: string };

/** Follows one row's accepted action to its settled state (UI4): re-reads the inventory, and for a reinstall the host keys,
 * every 30 s for at most 30 minutes, and latches once settled. */
export function useActionFollow({ provider, vps, refreshInventory }: { provider: ProviderStatus; vps: Vps; refreshInventory: () => Promise<boolean> }) {
    const [state, setState] = useState<FollowState | null>(null);
    const following = state !== null && !state.settled;
    const awaitingReinstallKeys = following && state.follow.action === "reinstall" && vps.status === "running";
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vps.id), awaitingReinstallKeys);
    const { expired } = useLivePolling(following, async () => {
        await refreshInventory();
        if (awaitingReinstallKeys) await hostKeys.refetch();
    });

    // Latches a settled follow during render, so a later state change does not restart it.
    if (following && followSettled(state.follow, vps, hostKeys.data ?? null)) setState({ ...state, settled: true });

    /** Reads the current host keys so a reinstall's follow can tell new keys from old (TRM5). */
    async function readBaseline(): Promise<Baseline> {
        const result = await hostKeys.refetch();
        if (result.isError) return { error: result.error.message };
        return { fingerprints: result.data === undefined ? null : fingerprints(result.data) };
    }

    /** Starts following an accepted action, or clears the follow when the action has nothing to follow. */
    function start(action: VpsActionName, baseline: readonly string[] | null) {
        const follow = followFor(action, vps, baseline);
        setState(follow && { follow, settled: false });
    }

    return { state, expired, hostKeys: hostKeys.data ?? null, hostKeysError: hostKeys.error, readBaseline, start };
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
    return <p role="status" className="text-xs text-emerald-300">Reinstalled. New host keys (unverified, first use): <span className="font-mono">{fingerprints(hostKeys).join(", ")}</span></p>;
}
