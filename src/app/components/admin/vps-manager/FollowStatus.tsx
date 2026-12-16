"use client";

import type { HostKeys, Vps } from "@/app/lib/vps-manager/types";
import type { FollowState } from "@/app/lib/vps-manager/vps-action-follow";
import { HostKeyList } from "./presentation";

/** A followed action's progress (UI4): in progress, or finished (a reinstall with its new host keys); the card says when it stops re-reading. */
export function FollowStatus({ state, hostKeys, hostKeysError, status }: { state: FollowState | undefined; hostKeys: HostKeys | null; hostKeysError: Error | null; status: Vps["status"] }) {
    if (state === undefined) return null;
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
