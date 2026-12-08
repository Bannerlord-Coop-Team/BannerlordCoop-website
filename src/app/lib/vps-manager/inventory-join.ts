import type { ControlPlaneHost, ProviderStatus, Vps, VpsList } from "./types";

/** One vendor-listed VPS with the CP host registered for it, or null when the CP has not registered it (INV2). */
export type RegisteredVps = { vps: Vps; controlPlaneHost: ControlPlaneHost | null };

/** One enabled provider's inventory read for the orphan check: its list once loaded, and whether its latest read failed. */
export type InventoryRead = { provider: ProviderStatus; list: VpsList | undefined; failed: boolean };

/** Why a provider's VPSs cannot be checked for orphans (INV3, PRV3). */
export type UncheckedReason = "loading" | "failed" | "incomplete" | "disabled" | "not_in_manager";

/** The INV3 orphans, plus each provider whose CP hosts were not checked and why. */
export type Orphans = {
    unregistered: Vps[];
    missing: ControlPlaneHost[];
    unchecked: { providerId: string; reason: UncheckedReason; hostCount: number }[];
};

/** The INV2 join key: provider id plus vendor id, ignoring case as the manager does for vendor ids. */
function joinKey(providerId: string, vendorId: string): string {
    return `${providerId}\u0000${vendorId.toLowerCase()}`;
}

/** Matches each vendor-listed VPS to the CP host with the same provider id and vendor id (INV2). */
export function joinRegistration(vpsList: readonly Vps[], hosts: readonly ControlPlaneHost[]): RegisteredVps[] {
    const byKey = new Map(hosts.map((host) => [joinKey(host.providerId, host.vendorId), host]));
    return vpsList.map((vps) => ({ vps, controlPlaneHost: byKey.get(joinKey(vps.providerId, vps.id)) ?? null }));
}

/** Flags vendor-listed VPSs the CP has not registered and CP hosts the vendor does not list, over the INV2 join;
 * a provider whose list failed, is incomplete, still loading or disabled flags none of its CP hosts as missing (INV3). */
export function findOrphans(providers: readonly ProviderStatus[], reads: readonly InventoryRead[], hosts: readonly ControlPlaneHost[]): Orphans {
    const lists = reads.flatMap((read) => (read.list !== undefined && !read.failed ? [read.list] : []));
    const listed = new Set(lists.flatMap((list) => list.items.map((vps) => joinKey(vps.providerId, vps.id))));
    const reason = (providerId: string) => uncheckedReason(providerId, providers, reads);
    const providerIds = new Set([...reads.map((read) => read.provider.id), ...hosts.map((host) => host.providerId)]);
    return {
        unregistered: lists.flatMap((list) => joinRegistration(list.items, hosts)).filter((row) => row.controlPlaneHost === null).map((row) => row.vps),
        missing: hosts.filter((host) => reason(host.providerId) === null && !listed.has(joinKey(host.providerId, host.vendorId))),
        unchecked: [...providerIds].flatMap((providerId) => {
            const why = reason(providerId);
            return why === null ? [] : [{ providerId, reason: why, hostCount: hosts.filter((host) => host.providerId === providerId).length }];
        }),
    };
}

/** Why a provider's CP hosts cannot be checked against its vendor list, or null when its complete list has loaded. */
function uncheckedReason(providerId: string, providers: readonly ProviderStatus[], reads: readonly InventoryRead[]): UncheckedReason | null {
    const provider = providers.find((candidate) => candidate.id === providerId);
    if (provider === undefined) return "not_in_manager";
    if (!provider.enabled) return "disabled";
    const read = reads.find((candidate) => candidate.provider.id === providerId);
    if (read?.failed) return "failed";
    if (read?.list === undefined) return "loading";
    return read.list.complete ? null : "incomplete";
}
