import type { Registration } from "../../../../supabase/functions/_shared/registered-vps-inventory";
import type { Order } from "./types";

// Order rules the Orders tab applies before and after createOrder (ORD2, UI4).

// The vendor VPS name: a hostname label, as the manager validates it (ORD2).
export const VPS_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/u;

/** Whether a VPS name is a lowercase hostname label the manager accepts (ORD2). */
export function isValidVpsName(name: string): boolean {
    return VPS_NAME_PATTERN.test(name);
}

/** Whether an order's VPS is ready but was ordered without the fleet SSH key, so its CP registration matters (ORD2).
 * `sshKeyApplied` describes the order, so it stays false after a reinstall installs the key. */
export function readyWithoutFleetKey(order: Order): boolean {
    return order.status === "ready" && !order.sshKeyApplied;
}

/** Whether to suggest a reinstall for the fleet SSH key (ORD2): only while the VPS is known to be unregistered, since after
 * that the CP's onboarding reports a failed login and the reinstall is refused (TRM2). */
export function suggestsFleetKeyReinstall(order: Order, registration: Registration): boolean {
    return readyWithoutFleetKey(order) && registration === "unregistered";
}

/** The refs of the listed orders still unsettled; an order settles at `ready` or by leaving the list (UI4). */
export function unsettledOrderRefs(orders: readonly Order[]): string[] {
    return orders.filter((order) => order.status !== "ready").map((order) => order.orderRef);
}
