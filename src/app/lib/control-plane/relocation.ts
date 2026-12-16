import { hostServedRegionKeys } from "./presentation";
import type { HostingAdminVpsHost, HostingJob, ManagedServer } from "./types";
import { hostingRegionLabel, type HostingRegionPayload } from "../../../../supabase/functions/_shared/hosting-regions";

/** The control plane runs a relocation as a migrate-region job. */
export const RELOCATION_JOB_ACTION = "migrate-region";
const ACTIVE_JOB_STATES = new Set(["queued", "running", "retry-wait"]);

type RelocationHost = Pick<HostingAdminVpsHost, "name" | "countryCode" | "locationId" | "region" | "availableServers" | "provenServers" | "occupiedSlots">;

export type RelocationRow = {
    server: ManagedServer;
    hostName: string | null;
    slotIndex: number | null;
    regionLabel: string;
    /** The server's active job, if any; another job blocks relocation until it finishes. */
    activeJob: Pick<HostingJob, "jobId" | "action" | "state"> | null;
};

export type RelocationHostOption = { name: string; freeSlots: number };
export type RelocationRegionOption = { region: string; label: string; freeSlots: number; hosts: RelocationHostOption[] };

/** Joins each server to the VPS slot it occupies and its newest active job. */
export function relocationRows(
    servers: readonly ManagedServer[],
    hosts: readonly RelocationHost[],
    jobs: readonly RelocationJob[],
): RelocationRow[] {
    const slots = occupiedSlotsByServer(hosts);
    const activeJobs = activeJobsByServer(jobs);
    return servers.map((server) => {
        const slot = slots.get(server.serverId);
        const job = activeJobs.get(server.serverId);
        return {
            server,
            hostName: slot?.hostName ?? null,
            slotIndex: slot?.slotIndex ?? null,
            regionLabel: hostingRegionLabel(server.friendlyRegion),
            activeJob: job ?? null,
        };
    });
}

type RelocationJob = Pick<HostingJob, "jobId" | "serverId" | "action" | "state" | "createdAt">;

/** The VPS slot each server occupies, by server ID. */
export function occupiedSlotsByServer(hosts: readonly Pick<HostingAdminVpsHost, "name" | "occupiedSlots">[]) {
    const slots = new Map<string, { hostName: string; slotIndex: number }>();
    for (const host of hosts) {
        for (const slot of Array.isArray(host.occupiedSlots) ? host.occupiedSlots : []) {
            slots.set(slot.serverId, { hostName: host.name, slotIndex: slot.slotIndex });
        }
    }
    return slots;
}

/** Each server's newest active job, preferring a relocation over any other job. */
export function activeJobsByServer(jobs: readonly RelocationJob[]) {
    const activeJobs = new Map<string, RelocationJob>();
    for (const job of jobs) {
        if (!ACTIVE_JOB_STATES.has(job.state)) continue;
        const current = activeJobs.get(job.serverId);
        // A relocation is what this view is about, so it wins over any other active job.
        if (current === undefined || (job.action === RELOCATION_JOB_ACTION && current.action !== RELOCATION_JOB_ACTION)
            || (job.action === current.action && job.createdAt > current.createdAt)) activeJobs.set(job.serverId, job);
    }
    return new Map([...activeJobs].map(([serverId, job]) => [serverId, { jobId: job.jobId, action: job.action, state: job.state }]));
}

/**
 * Lists the regions a server could move to, each with the VPS hosts that serve it, excluding the host it is on.
 * Counts use launch-proven admissible candidates; older CP responses fall back to their legacy count.
 * Source bytes, target headroom and job fences are revalidated by the control plane when the job is queued.
 */
export function relocationTargets(
    hosts: readonly RelocationHost[],
    catalog: readonly HostingRegionPayload[] | null,
    currentHostName: string | null,
    options: { includeLegacyRegion?: boolean } = {},
): RelocationRegionOption[] {
    const byRegion = new Map<string, RelocationHostOption[]>();
    for (const host of hosts) {
        if (host.name === currentHostName) continue;
        const candidates = host.provenServers ?? host.availableServers;
        const freeSlots = Number.isSafeInteger(candidates) && candidates > 0 ? candidates : 0;
        for (const region of hostServedRegionKeys(host, catalog, options.includeLegacyRegion)) {
            const regionHosts = byRegion.get(region) ?? [];
            regionHosts.push({ name: host.name, freeSlots });
            byRegion.set(region, regionHosts);
        }
    }
    const order = catalog?.map((entry) => entry.region) ?? [];
    return [...byRegion.entries()]
        .sort(([left], [right]) => rank(order, left) - rank(order, right) || left.localeCompare(right))
        .map(([region, regionHosts]) => ({
            region,
            label: hostingRegionLabel(region),
            freeSlots: regionHosts.reduce((total, host) => total + host.freeSlots, 0),
            hosts: regionHosts.sort((left, right) => left.name.localeCompare(right.name)),
        }));
}

function rank(order: readonly string[], region: string) {
    const index = order.indexOf(region);
    return index === -1 ? order.length : index;
}
