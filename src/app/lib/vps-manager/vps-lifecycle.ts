import type { Registration } from "./inventory-join";
import type { ActionType, Capability, HostKeys, TermResult, Vps, VpsActionResult, VpsManagerWrites, VpsTarget } from "./types";

// Which lifecycle actions a VPS row offers, which the website refuses (TRM2), and when a followed action has settled (UI4).

type VpsSuffix<T> = T extends `vps.${infer Name}` ? Name : never;
/** A lifecycle action, named by its audit action type's `vps.` suffix, so its audit label and its button label are one. */
export type VpsActionName = Exclude<VpsSuffix<ActionType>, "order">;

/** One confirmed action on a VPS; only a reinstall carries its image (TRM5). */
export type VpsActionIntent<N extends VpsActionName = VpsActionName> = {
    [K in N]: { action: K; target: VpsTarget } & (K extends "reinstall" ? { imageId: string } : unknown);
}[N];

/** What one action is: the capability a provider must declare (TRM1, TRM4, TRM5), its label, what to check in the re-read
 * row after an unknown outcome (the spec's OutcomeUnknown checks, UI6), and its write. */
type VpsActionSpec<N extends VpsActionName> = {
    capability: Capability;
    label: string;
    check: string;
    send(writes: VpsManagerWrites, intent: VpsActionIntent<N>, key: string): Promise<TermResult | VpsActionResult>;
};

// Every lifecycle action keyed by its name: the one place its capability, label, check and write live.
export const VPS_ACTIONS: { [N in VpsActionName]: VpsActionSpec<N> } = {
    cancel_at_term_end: {
        capability: "term_control", label: "Cancel at term end", send: (writes, { target }, key) => writes.cancelAtTermEnd(target, key),
        check: "Cancellation shows Pending once it applied; if it shows Unknown, cancelling again is safe.",
    },
    undo_cancel: {
        capability: "undo_cancel", label: "Undo cancel", send: (writes, { target }, key) => writes.undoCancel(target, key),
        check: "Cancellation shows None once undone; if it shows Unknown, undoing again is safe.",
    },
    reboot: {
        capability: "reboot", label: "Reboot", send: (writes, { target }, key) => writes.reboot(target, key),
        check: "a reboot is harmless to repeat.",
    },
    rescue: {
        capability: "rescue", label: "Rescue", send: (writes, { target }, key) => writes.rescue(target, key),
        check: "the status reaches rescue once it applied; this row keeps checking.",
    },
    reinstall: {
        capability: "reinstall", label: "Reinstall", send: (writes, { target, imageId }, key) => writes.reinstall({ ...target, imageId }, key),
        check: "the status reaches running with new host keys once it applied; this row keeps checking.",
    },
};

/** Sends one confirmed action through its write. */
export function sendVpsAction<N extends VpsActionName>(writes: VpsManagerWrites, intent: VpsActionIntent<N>, key: string) {
    const spec: VpsActionSpec<N> = VPS_ACTIONS[intent.action];
    return spec.send(writes, intent, key);
}

/** The actions this provider declares, leaving out those whose term state is already in place. */
export function offeredVpsActions(capabilities: readonly Capability[], vps: Vps): VpsActionName[] {
    return (Object.keys(VPS_ACTIONS) as VpsActionName[])
        .filter((action) => capabilities.includes(VPS_ACTIONS[action].capability))
        .filter((action) => !termAlreadyInPlace(action, vps.billing.cancellationPending));
}

/** Whether a term action would change nothing: cancel with a cancel pending, undo with none pending (unknown offers both). */
function termAlreadyInPlace(action: VpsActionName, cancellationPending: boolean | null): boolean {
    if (action === "cancel_at_term_end") return cancellationPending === true;
    if (action === "undo_cancel") return cancellationPending === false;
    return false;
}

/** Whether the action destroys or ends the VPS, so it needs the typed VPS name (TRM3) and is refused for CP hosts (TRM2). */
export function isDestructive(action: VpsActionName): boolean {
    return action === "cancel_at_term_end" || action === "reinstall";
}

/** Why cancel or reinstall is refused for this VPS (TRM2): it is CP-registered, or the CP host list is unreadable; null when allowed. */
export function destructiveActionRefusal(action: VpsActionName, registration: Registration): string | null {
    if (!isDestructive(action) || registration === "unregistered") return null;
    if (registration === "unknown") return "The control plane host list has not loaded, so it is unknown whether the control plane uses this VPS.";
    return "The control plane has registered this VPS; retire it there first.";
}

/** Why a reinstall cannot be offered: the provider allowlists no image (TRM5); null when it can. */
export function reinstallImageRefusal(imageIds: readonly string[]): string | null {
    return imageIds.length === 0 ? "The VPS Manager allowlists no images for this provider." : null;
}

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
