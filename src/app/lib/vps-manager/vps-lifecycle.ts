import type { Capability, ControlPlaneHost, HostKeys, Order, Vps } from "./types";

// Which lifecycle actions a VPS row offers, which the website refuses (TRM2), and when a followed action has settled (UI4).

export type VpsActionName = "cancel" | "undo_cancel" | "reboot" | "rescue" | "reinstall";

// The capability a provider must declare for each action (TRM1, TRM4, TRM5).
const ACTION_CAPABILITY: Record<VpsActionName, Capability> = {
    cancel: "term_control", undo_cancel: "undo_cancel", reboot: "reboot", rescue: "rescue", reinstall: "reinstall",
};
// Live state is re-read every 30 s and given up after 30 minutes (UI4).
export const LIVE_POLL_MILLISECONDS = 30_000;
export const LIVE_POLL_LIMIT_MILLISECONDS = 30 * 60_000;

/** The actions this provider declares, leaving out a cancel already pending and an undo with nothing pending. */
export function offeredVpsActions(capabilities: readonly Capability[], vps: Vps): VpsActionName[] {
    const pending = vps.billing.cancellationPending;
    return (Object.keys(ACTION_CAPABILITY) as VpsActionName[])
        .filter((action) => capabilities.includes(ACTION_CAPABILITY[action]))
        .filter((action) => !(action === "cancel" && pending === true) && !(action === "undo_cancel" && pending === false));
}

/** Why cancel or reinstall is refused for this VPS (TRM2): it is CP-registered, or the CP host list is unreadable; null when allowed. */
export function destructiveActionRefusal(action: VpsActionName, hostsKnown: boolean, host: ControlPlaneHost | null): string | null {
    if (action !== "cancel" && action !== "reinstall") return null;
    if (!hostsKnown) return "The control plane host list has not loaded, so it is unknown whether the control plane uses this VPS.";
    if (host !== null) return "The control plane has registered this VPS; retire it there first.";
    return null;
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

/** Whether any listed order is still unsettled; an order settles at `ready` or by leaving the list (UI4). */
export function hasUnsettledOrder(orders: readonly Order[]): boolean {
    return orders.some((order) => order.status !== "ready");
}
