import type { ControlPlaneHost, Vps } from "./types";

/** One vendor-listed VPS with the CP host registered for it, or null when the CP has not registered it (INV2). */
export type RegisteredVps = { vps: Vps; controlPlaneHost: ControlPlaneHost | null };

/** The INV2 join key: provider id plus vendor id, ignoring case as the manager does for vendor ids. */
function joinKey(providerId: string, vendorId: string): string {
    return `${providerId}\u0000${vendorId.toLowerCase()}`;
}

/** Matches each vendor-listed VPS to the CP host with the same provider id and vendor id (INV2). */
export function joinRegistration(vpsList: readonly Vps[], hosts: readonly ControlPlaneHost[]): RegisteredVps[] {
    const byKey = new Map(hosts.map((host) => [joinKey(host.providerId, host.vendorId), host]));
    return vpsList.map((vps) => ({ vps, controlPlaneHost: byKey.get(joinKey(vps.providerId, vps.id)) ?? null }));
}
