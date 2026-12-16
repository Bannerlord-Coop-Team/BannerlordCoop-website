import { canWrite, type WriteCapability } from "./capabilities";
import type { Registration } from "../../../../supabase/functions/_shared/registered-vps-inventory";
import type { ProviderStatus, TermResult, Vps, VpsActionResult, VpsManagerWrites, VpsActionRequest } from "./types";

// Which lifecycle actions a VPS row offers and which the website refuses (TRM2).

/** A lifecycle action, named by its audit action type's `vps.` suffix, so its audit label and its button label are one. */
export type VpsActionName = "cancel_at_term_end" | "undo_cancel" | "reboot" | "rescue" | "reinstall";

/** One confirmed action on a VPS; only a reinstall carries its image (TRM5). */
export type VpsActionIntent =
    | { action: Exclude<VpsActionName, "reinstall">; target: VpsActionRequest }
    | { action: "reinstall"; target: VpsActionRequest; imageId: string };

/** Whether the action takes an allowlisted image (TRM5): the one rule for its form's image select, its refusal and its intent. */
export const takesImage = (action: VpsActionName): action is "reinstall" => action === "reinstall";

/** The intent of the named action. */
type IntentOf<N extends VpsActionName> = VpsActionIntent & { action: N };

/** What one action is: the capability a provider must declare (TRM1, TRM4, TRM5), its label, what to check in the re-read
 * row after an unknown outcome (the spec's OutcomeUnknown checks, UI6), whether it is destructive, and its write. */
type VpsActionSpec<N extends VpsActionName> = {
    capability: WriteCapability;
    label: string;
    check: string;
    // Destroys or ends the VPS: typed VPS name (TRM3), refused for CP hosts (TRM2).
    destructive?: true;
    send(writes: VpsManagerWrites, intent: IntentOf<N>, key: string): Promise<TermResult | VpsActionResult>;
};

// Every lifecycle action keyed by its name: the one place its capability, label, check, guards and write live.
export const VPS_ACTIONS: { [N in VpsActionName]: VpsActionSpec<N> } = {
    cancel_at_term_end: {
        capability: "term_control",
        label: "Cancel at term end",
        check: "Cancellation shows Pending once it applied; if it shows Unknown, cancelling again is safe.",
        destructive: true,
        send: (writes, { target }, key) => writes.cancelAtTermEnd(target, key),
    },
    undo_cancel: {
        capability: "undo_cancel",
        label: "Undo cancel",
        check: "Cancellation shows None once undone; if it shows Unknown, undoing again is safe.",
        send: (writes, { target }, key) => writes.undoCancel(target, key),
    },
    reboot: {
        capability: "reboot",
        label: "Reboot",
        check: "A reboot is harmless to repeat.",
        send: (writes, { target }, key) => writes.reboot(target, key),
    },
    rescue: {
        capability: "rescue",
        label: "Rescue",
        check: "The status reaches rescue once it applied; this row keeps checking.",
        send: (writes, { target }, key) => writes.rescue(target, key),
    },
    reinstall: {
        capability: "reinstall",
        label: "Reinstall",
        check: "The status reaches running with new host keys once it applied; this row keeps checking.",
        destructive: true,
        send: (writes, { target, imageId }, key) => writes.reinstall({ ...target, imageId }, key),
    },
};

/** Sends one confirmed action through its write. */
export function sendVpsAction<N extends VpsActionName>(writes: VpsManagerWrites, intent: IntentOf<N>, key: string) {
    const spec: VpsActionSpec<N> = VPS_ACTIONS[intent.action];
    return spec.send(writes, intent, key);
}

/** The actions this provider declares, none under the read-only switch (PRV3); undo only while a cancel is pending or unknown (TRM1). */
export function offeredVpsActions(provider: ProviderStatus, vps: Vps, readOnly: boolean): VpsActionName[] {
    return (Object.keys(VPS_ACTIONS) as VpsActionName[])
        .filter((action) => canWrite(provider, VPS_ACTIONS[action].capability, readOnly))
        .filter((action) => action !== "undo_cancel" || undoApplies(vps));
}

/** Whether undoing a cancel can apply: a cancel is pending or the vendor cannot tell (TRM1). */
function undoApplies(vps: Vps): boolean {
    return vps.billing.cancellationPending !== false;
}

/** Whether the action destroys or ends the VPS, so it needs the typed VPS name (TRM3). */
export function isDestructive(action: VpsActionName): boolean {
    return VPS_ACTIONS[action].destructive === true;
}

/** Why the website refuses the action on this VPS: CP-registered or an unread CP host list (TRM2), or no allowlisted image (TRM5); null when allowed. */
export function vpsActionRefusal(action: VpsActionName, registration: Registration, imageIds: readonly string[]): string | null {
    const { destructive } = VPS_ACTIONS[action];
    if (destructive && registration === "unknown") return "The control plane host list has not loaded, so it is unknown whether the control plane uses this VPS.";
    if (destructive && registration !== "unregistered") return "The control plane has registered this VPS; retire it there first.";
    if (takesImage(action) && imageIds.length === 0) return "The VPS Manager allowlists no images for this provider.";
    return null;
}
