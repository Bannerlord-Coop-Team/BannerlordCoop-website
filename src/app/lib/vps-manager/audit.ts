import type { ActionType } from "./types";

// The audit log view (UI7): its tab key, action type labels and the users the website resolves to names.
export const CONTROL_PLANE_USER = "control-plane";
// The `?view=` key of the Audit tab; the server page reads it to load administrator names only for that tab.
export const AUDIT_VIEW = "audit";

/** An administrator's Supabase user id and the name the website shows for them. */
export type AdminName = { id: string; name: string };

// Keyed by the closed `ActionType` enum, so a new action type fails the type check until it gets a label (AUD2).
const ACTION_LABELS: Record<ActionType, string> = {
    "vps.order": "Order VPS",
    "vps.cancel_at_term_end": "Cancel at term end",
    "vps.undo_cancel": "Undo cancel",
    "vps.reboot": "Reboot",
    "vps.rescue": "Rescue",
    "vps.reinstall": "Reinstall",
    "invoice.pay": "Pay invoice",
};

/** Every audit action type, in the enum's order. */
export const AUDIT_ACTION_TYPES = Object.keys(ACTION_LABELS) as ActionType[];

/** Names an action type for people. */
export function actionTypeLabel(actionType: ActionType): string {
    return ACTION_LABELS[actionType];
}

/** Names an audit user: the control plane, an administrator the website knows, else the raw user id. */
export function auditUserLabel(user: string, admins: readonly AdminName[] | null): string {
    if (user === CONTROL_PLANE_USER) return "Control plane";
    return admins?.find((admin) => admin.id === user)?.name ?? user;
}
