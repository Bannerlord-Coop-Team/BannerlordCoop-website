import type { HostKeys, Vps } from "./types";
import type { VpsActionName } from "./vps-lifecycle";

// When an accepted lifecycle action has settled (UI4), telling a reinstall's new host keys from those read before it (TRM5).

/** Whether the action must read host keys before submitting so its follow can tell new keys from old (TRM5, UI4). */
export function needsReinstallBaseline(action: VpsActionName, vps: Vps): boolean {
    return action === "reinstall" && vps.status === "running";
}

/** The host keys read before an action is sent (TRM5): the baseline (null when none was needed), or why the read failed. */
export type PreparedBaseline = { baseline: readonly string[] | null } | { error: string };

/** An accepted action still followed to its settled state: rescue, a reboot out of rescue, or a reinstall with the
 * host-key fingerprints read before submitting (null when the VPS was not running then). */
export type ActionFollow =
    | { action: "rescue" }
    | { action: "reboot_from_rescue" }
    | { action: "reinstall"; baseline: readonly string[] | null };

/** A row's accepted action, followed until settled and then latched, so a later state change does not restart it (UI4). */
export type FollowState = { follow: ActionFollow; settled: boolean };

/** Each row's follow, keyed by VPS id. */
export type Follows = ReadonlyMap<string, FollowState>;

/** The follow an accepted action needs, or null when there is nothing to follow (a reboot not from rescue, term changes,
 * a reinstall whose baseline read failed, since a null baseline on a running VPS would settle on its old keys). */
export function followFor(action: VpsActionName, vps: Vps, prepared: PreparedBaseline): ActionFollow | null {
    if (action === "rescue") return { action };
    if (action === "reinstall") return "error" in prepared ? null : { action, baseline: prepared.baseline };
    if (action === "reboot" && vps.status === "rescue") return { action: "reboot_from_rescue" };
    return null;
}

/** The follows with one row's follow started, or removed when its action has nothing to follow. */
export function withFollow(follows: Follows, vpsId: string, follow: ActionFollow | null): Follows {
    const next = new Map(follows);
    if (follow === null) next.delete(vpsId);
    else next.set(vpsId, { follow, settled: false });
    return next;
}

/** Whether a followed reinstall has reached `running`, so only its new host keys can settle it (TRM5). */
function awaitsHostKeys(follow: ActionFollow, vps: Vps): boolean {
    return follow.action === "reinstall" && vps.status === "running";
}

/** Whether a followed action has settled (UI4); a reinstall needs `running` and host keys differing from the baseline. */
export function followSettled(follow: ActionFollow, vps: Vps, hostKeys: HostKeys | null): boolean {
    if (follow.action === "rescue") return vps.status === "rescue";
    if (follow.action === "reboot_from_rescue") return vps.status === "running";
    if (!awaitsHostKeys(follow, vps) || hostKeys === null) return false;
    if (follow.baseline === null) return true;
    const baseline = new Set(follow.baseline);
    const current = fingerprints(hostKeys);
    const keysChanged = current.length !== baseline.size || current.some((fingerprint) => !baseline.has(fingerprint));
    return keysChanged;
}

/** The VPSs whose unsettled follow now needs their host keys re-read to settle (TRM5). */
export function vpsIdsAwaitingHostKeys(follows: Follows, vpsList: readonly Vps[]): string[] {
    return vpsList.filter((vps) => {
        const state = follows.get(vps.id);
        return state !== undefined && !state.settled && awaitsHostKeys(state.follow, vps);
    }).map((vps) => vps.id);
}

/** The follows with every newly settled one latched (UI4); the same map when none settled, so the owner updates only on a change. */
export function latchSettled(follows: Follows, vpsList: readonly Vps[], hostKeysOf: ReadonlyMap<string, HostKeys | null>): Follows {
    let next: Map<string, FollowState> | undefined;
    for (const vps of vpsList) {
        const state = follows.get(vps.id);
        if (state === undefined || state.settled) continue;
        if (!followSettled(state.follow, vps, hostKeysOf.get(vps.id) ?? null)) continue;
        next ??= new Map(follows);
        next.set(vps.id, { ...state, settled: true });
    }
    return next ?? follows;
}

/** Whether the inventory card keeps re-reading (UI4): any VPS reinstalling, also one this page did not start, or any follow unsettled. */
export function needsLivePoll(follows: Follows, vpsList: readonly Vps[]): boolean {
    const reinstalling = vpsList.some((vps) => vps.status === "reinstalling");
    const unsettled = [...follows.values()].some((state) => !state.settled);
    return reinstalling || unsettled;
}

/** A host-key read's SHA-256 fingerprints. */
export function fingerprints(hostKeys: HostKeys): string[] {
    return hostKeys.keys.map((key) => key.sha256);
}
