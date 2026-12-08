import type { HostKeys, Vps } from "./types";
import type { VpsActionName } from "./vps-lifecycle";

// When an accepted lifecycle action has settled (UI4), telling a reinstall's new host keys from those read before it (TRM5).

/** Whether the action must read host keys before submitting so its follow can tell new keys from old (TRM5, UI4). */
export function needsReinstallBaseline(action: VpsActionName, vps: Vps): boolean {
    return action === "reinstall" && vps.status === "running";
}

/** An accepted action still followed to its settled state: rescue, a reboot out of rescue, or a reinstall with the
 * host-key fingerprints read before submitting (null when the VPS was not running then). */
export type ActionFollow =
    | { action: "rescue" }
    | { action: "reboot_from_rescue" }
    | { action: "reinstall"; baseline: readonly string[] | null };

/** The follow an accepted action needs, or null when there is nothing to follow (a reboot not from rescue, term changes). */
export function followFor(action: VpsActionName, vps: Vps, baseline: readonly string[] | null): ActionFollow | null {
    if (action === "rescue") return { action };
    if (action === "reinstall") return { action, baseline };
    if (action === "reboot" && vps.status === "rescue") return { action: "reboot_from_rescue" };
    return null;
}

/** Whether a followed action has settled (UI4); a reinstall needs `running` and host keys differing from the baseline. */
export function followSettled(follow: ActionFollow, vps: Vps, hostKeys: HostKeys | null): boolean {
    if (follow.action === "rescue") return vps.status === "rescue";
    if (follow.action === "reboot_from_rescue") return vps.status === "running";
    if (vps.status !== "running" || hostKeys === null) return false;
    if (follow.baseline === null) return true;
    const baseline = new Set(follow.baseline);
    const current = fingerprints(hostKeys);
    return current.length !== baseline.size || current.some((fingerprint) => !baseline.has(fingerprint));
}

/** A host-key read's SHA-256 fingerprints. */
export function fingerprints(hostKeys: HostKeys): string[] {
    return hostKeys.keys.map((key) => key.sha256);
}
