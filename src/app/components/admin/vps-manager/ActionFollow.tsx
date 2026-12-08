"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { HostKeys, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { fingerprints, needsReinstallBaseline } from "@/app/lib/vps-manager/vps-action-follow";
import type { VpsActionName } from "@/app/lib/vps-manager/vps-lifecycle";
import { HostKeyList } from "./presentation";
import { hostKeysRead } from "./read-definitions";
import type { FollowState } from "./use-inventory-follows";
import { useOnDemandRead } from "./use-reads";

/** One row's host keys, in the cache entry the card's follow re-reads, and the baseline a reinstall reads before it is sent (TRM5). */
export function useHostKeyBaseline(provider: ProviderStatus, vps: Vps) {
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vps.id), false);

    /** Reads the baseline host keys when the action needs them (TRM5): the baseline (null when none is needed), or why the read failed. */
    async function prepare(action: VpsActionName): Promise<{ baseline: readonly string[] | null } | { error: string }> {
        if (!needsReinstallBaseline(action, vps)) return { baseline: null };
        const result = await hostKeys.refetch();
        if (result.isError) return { error: result.error.message };
        if (result.data === undefined) return { error: "The host keys were not read." };
        return { baseline: fingerprints(result.data) };
    }

    return { hostKeys, prepare };
}

/** A followed action's progress (UI4): in progress, or finished (a reinstall with its new host keys); the card says when it stops re-reading. */
export function FollowStatus({ state, hostKeys, status }: { state: FollowState | undefined; hostKeys: UseQueryResult<HostKeys>; status: Vps["status"] }) {
    if (state === undefined) return null;
    if (state.settled) return <SettledStatus reinstall={state.follow.action === "reinstall"} hostKeys={hostKeys.data ?? null} status={status} />;
    return (
        <>
            <p role="status" className="text-xs text-foreground-muted">In progress: the VPS is {status}.</p>
            {hostKeys.error && <p role="alert" className="text-xs text-amber-300">The host keys could not be read ({hostKeys.error.message}).</p>}
        </>
    );
}

/** A settled follow: a reinstall with its new host keys, marked unverified (TRM5, ORD5), else the state it reached. */
function SettledStatus({ reinstall, hostKeys, status }: { reinstall: boolean; hostKeys: HostKeys | null; status: Vps["status"] }) {
    if (!reinstall || hostKeys === null) return <p role="status" className="text-xs text-emerald-300">Finished: the VPS is {status}.</p>;
    return <div role="status" className="text-xs text-emerald-300">Reinstalled. New host keys: <HostKeyList hostKeys={hostKeys} /></div>;
}
