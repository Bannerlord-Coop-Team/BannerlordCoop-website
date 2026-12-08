import { declares } from "./capabilities";
import type { Registration } from "./inventory-join";
import type { Capability, ProviderStatus, TermResult, Vps, VpsActionResult, VpsManagerWrites, VpsTarget } from "./types";

// Which lifecycle actions a VPS row offers and which the website refuses (TRM2).

/** A lifecycle action, named by its audit action type's `vps.` suffix, so its audit label and its button label are one. */
export type VpsActionName = "cancel_at_term_end" | "undo_cancel" | "reboot" | "rescue" | "reinstall";

/** One confirmed action on a VPS; only a reinstall carries its image (TRM5). */
export type VpsActionIntent =
    | { action: Exclude<VpsActionName, "reinstall">; target: VpsTarget }
    | { action: "reinstall"; target: VpsTarget; imageId: string };

/** The intent of the named action. */
type IntentOf<N extends VpsActionName> = VpsActionIntent & { action: N };

/** What one action is: the capability a provider must declare (TRM1, TRM4, TRM5), its label, what to check in the re-read
 * row after an unknown outcome (the spec's OutcomeUnknown checks, UI6), and its write. */
type VpsActionSpec<N extends VpsActionName> = {
    capability: Capability;
    label: string;
    check: string;
    send(writes: VpsManagerWrites, intent: IntentOf<N>, key: string): Promise<TermResult | VpsActionResult>;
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
export function sendVpsAction<N extends VpsActionName>(writes: VpsManagerWrites, intent: IntentOf<N>, key: string) {
    const spec: VpsActionSpec<N> = VPS_ACTIONS[intent.action];
    return spec.send(writes, intent, key);
}

/** The actions this provider declares, leaving out those whose term state is already in place. */
export function offeredVpsActions(provider: ProviderStatus, vps: Vps): VpsActionName[] {
    return (Object.keys(VPS_ACTIONS) as VpsActionName[])
        .filter((action) => declares(provider, VPS_ACTIONS[action].capability))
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
