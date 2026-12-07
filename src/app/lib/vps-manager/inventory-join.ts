import { divideMicrocents, sumMicrocents } from "./money";
import type { CpHost, RunRateRow, Vps } from "./types";

/** One vendor-listed VPS with the CP host registered for it, or null when the CP has not registered it (INV2). */
export type RegisteredVps = { vps: Vps; cpHost: CpHost | null };

/** A provider's run-rate in one region with its occupied CP slots; slot fields are null while the join is unknown (EXP4). */
export type RegionRunRate = {
    regionId: string | null;
    vpsCount: number;
    monthlyMicrocents: number;
    manual: boolean;
    occupiedSlots: number | null;
    perSlotMicrocents: number | null;
};

/** The INV2 join key: provider id plus vendor id, ignoring case as the manager does for vendor ids. */
function joinKey(providerId: string, vendorId: string): string {
    return `${providerId}\u0000${vendorId.toLowerCase()}`;
}

/** Matches each vendor-listed VPS to the CP host with the same provider id and vendor id (INV2). */
export function joinRegistration(vpsList: readonly Vps[], cpHosts: readonly CpHost[]): RegisteredVps[] {
    const hosts = new Map(cpHosts.map((host) => [joinKey(host.providerId, host.vendorId), host]));
    return vpsList.map((vps) => ({ vps, cpHost: hosts.get(joinKey(vps.providerId, vps.id)) ?? null }));
}

/** Merges a provider's run-rate rows per region and divides each by the region's occupied CP slots (EXP4). */
export function runRatePerSlot(rows: readonly RunRateRow[], registered: readonly RegisteredVps[] | null): RegionRunRate[] {
    const regionIds = [...new Set(rows.map((row) => row.regionId))];
    return regionIds.map((regionId) => {
        const regionRows = rows.filter((row) => row.regionId === regionId);
        const monthlyMicrocents = sumMicrocents(regionRows.map((row) => row.monthly.amountMicrocents));
        const occupiedSlots = registered === null ? null : occupiedSlotsIn(regionId, registered);
        return {
            regionId,
            vpsCount: regionRows.reduce((total, row) => total + row.vpsCount, 0),
            monthlyMicrocents,
            manual: regionRows.some((row) => row.source === "manual"),
            occupiedSlots,
            perSlotMicrocents: occupiedSlots ? divideMicrocents(monthlyMicrocents, occupiedSlots) : null,
        };
    });
}

/** Counts occupied CP slots on the registered VPSs the vendor places in this region. */
function occupiedSlotsIn(regionId: string | null, registered: readonly RegisteredVps[]): number {
    return registered
        .filter(({ vps }) => (vps.region?.id ?? null) === regionId)
        .reduce((total, { cpHost }) => total + (cpHost?.occupiedSlots ?? 0), 0);
}
