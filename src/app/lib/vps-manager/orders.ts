import type { Order } from "./types";

// Order rules the Orders tab applies before and after createOrder (ORD2, UI4).

// The vendor VPS name: a hostname label, as the manager validates it (ORD2).
export const VPS_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/u;

/** Whether a VPS name is a lowercase hostname label the manager accepts (ORD2). */
export function isValidVpsName(name: string): boolean {
    return VPS_NAME_PATTERN.test(name);
}

/** The refs of the listed orders still unsettled; an order settles at `ready` or by leaving the list (UI4). */
export function unsettledOrderRefs(orders: readonly Order[]): string[] {
    return orders.filter((order) => order.status !== "ready").map((order) => order.orderRef);
}
