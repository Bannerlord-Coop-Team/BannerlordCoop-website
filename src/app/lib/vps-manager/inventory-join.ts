import {
    type ControlPlaneHost, type Registration, registrationLookup, vpsJoinKey,
} from "../../../../supabase/functions/_shared/registered-vps-inventory";
import type { ProviderStatus, Vps, VpsList } from "./types";

/** One vendor-listed VPS with its CP registration (INV2). */
export type RegisteredVps = { vps: Vps; registration: Registration };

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

/** Finds a VPS's registration by provider id and vendor id (INV2); every one is unknown while the CP host list is unread (undefined). */
export function registrationLookupOrUnknown(hosts: readonly ControlPlaneHost[] | undefined): (providerId: string, vendorId: string) => Registration {
    if (hosts === undefined) return () => "unknown";
    return registrationLookup(hosts);
}

/** Pairs each vendor-listed VPS with its registration (INV2). */
export function joinRegistration(vpsList: readonly Vps[], hosts: readonly ControlPlaneHost[] | undefined): RegisteredVps[] {
    const registrationOf = registrationLookupOrUnknown(hosts);
    return vpsList.map((vps) => ({ vps, registration: registrationOf(vps.providerId, vps.id) }));
}

/** Flags vendor-listed VPSs the CP has not registered and CP hosts the vendor does not list, over the INV2 join;
 * a provider whose list failed, is incomplete, still loading or disabled flags none of its CP hosts as missing (INV3). */
export function findOrphans(providers: readonly ProviderStatus[], reads: readonly InventoryRead[], hosts: readonly ControlPlaneHost[]): Orphans {
    const vendorListed = reads.flatMap((read) => (read.data !== undefined && !read.failed ? read.data.items : []));
    const listedKeys = new Set(vendorListed.map((vps) => vpsJoinKey(vps.providerId, vps.id)));
    const isMissing = (host: ControlPlaneHost) => !listedKeys.has(vpsJoinKey(host.providerId, host.vendorId));
    const providerIds = new Set([...reads.map((read) => read.provider.id), ...hosts.map((host) => host.providerId)]);
    const unregistered = joinRegistration(vendorListed, hosts).filter((row) => row.registration === "unregistered").map((row) => row.vps);
    const missing: ControlPlaneHost[] = [];
    const unchecked: Orphans["unchecked"] = [];
    for (const providerId of providerIds) {
        const providerHosts = hosts.filter((host) => host.providerId === providerId);
        const reason = uncheckedReason(providerId, providers, reads);
        if (reason === null) {
            missing.push(...providerHosts.filter(isMissing));
            continue;
        }
        unchecked.push({ providerId, reason, hostCount: providerHosts.length });
    }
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
