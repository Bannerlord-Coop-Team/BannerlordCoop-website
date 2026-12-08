import { vpsJoinKey } from "../../../../supabase/functions/_shared/vps-manager-data";
import type { ControlPlaneHost, ProviderStatus, Vps, VpsList } from "./types";

/** One vendor-listed VPS with the CP host registered for it, or null when the CP has not registered it (INV2). */
export type RegisteredVps = { vps: Vps; controlPlaneHost: ControlPlaneHost | null };

/** One enabled provider's inventory read, as `useProviderReads` gives it: the list once loaded, and whether the latest read failed. */
export type InventoryRead = { provider: ProviderStatus; data: VpsList | undefined; failed: boolean };

/** Why a provider's VPSs cannot be checked for orphans (INV3, PRV3). */
export type UncheckedReason = "loading" | "failed" | "incomplete" | "disabled" | "not_in_manager";

/** The INV3 orphans, plus each provider whose CP hosts were not checked and why. */
export type Orphans = {
    unregistered: Vps[];
    missing: ControlPlaneHost[];
    unchecked: { providerId: string; reason: UncheckedReason; hostCount: number }[];
};

/** Matches each vendor-listed VPS to the CP host with the same provider id and vendor id (INV2). */
export function joinRegistration(vpsList: readonly Vps[], hosts: readonly ControlPlaneHost[]): RegisteredVps[] {
    const byKey = new Map(hosts.map((host) => [vpsJoinKey(host.providerId, host.vendorId), host]));
    return vpsList.map((vps) => ({ vps, controlPlaneHost: byKey.get(vpsJoinKey(vps.providerId, vps.id)) ?? null }));
}

/** Flags vendor-listed VPSs the CP has not registered and CP hosts the vendor does not list, over the INV2 join;
 * a provider whose list failed, is incomplete, still loading or disabled flags none of its CP hosts as missing (INV3). */
export function findOrphans(providers: readonly ProviderStatus[], reads: readonly InventoryRead[], hosts: readonly ControlPlaneHost[]): Orphans {
    const providerIds = new Set([...reads.map((read) => read.provider.id), ...hosts.map((host) => host.providerId)]);
    const reasons = new Map([...providerIds].map((providerId) => [providerId, uncheckedReason(providerId, providers, reads)]));
    const lists = reads.flatMap((read) => (read.data !== undefined && !read.failed ? [read.data] : []));
    const listed = new Set(lists.flatMap((list) => list.items.map((vps) => vpsJoinKey(vps.providerId, vps.id))));

    const unregistered = lists.flatMap((list) => joinRegistration(list.items, hosts))
        .filter((row) => row.controlPlaneHost === null)
        .map((row) => row.vps);
    const missing = hosts.filter((host) => reasons.get(host.providerId) === null && !listed.has(vpsJoinKey(host.providerId, host.vendorId)));
    const unchecked = [...reasons].flatMap(([providerId, reason]) => (reason === null ? [] : [{
        providerId, reason, hostCount: hosts.filter((host) => host.providerId === providerId).length,
    }]));
    return { unregistered, missing, unchecked };
}

/** Why a provider's CP hosts cannot be checked against its vendor list, or null when its complete list has loaded. */
function uncheckedReason(providerId: string, providers: readonly ProviderStatus[], reads: readonly InventoryRead[]): UncheckedReason | null {
    const provider = providers.find((candidate) => candidate.id === providerId);
    if (provider === undefined) return "not_in_manager";
    if (!provider.enabled) return "disabled";
    const read = reads.find((candidate) => candidate.provider.id === providerId);
    if (read?.failed) return "failed";
    if (read?.data === undefined) return "loading";
    return read.data.complete ? null : "incomplete";
}
