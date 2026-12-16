"use client";

import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { RunnerOnboardingStatus } from "@/app/components/admin/RunnerOnboardingStatus";
import { VpsSlotCapacityRaise } from "@/app/components/admin/VpsSlotCapacityRaise";
import { VpsSlotDecommission } from "@/app/components/admin/VpsSlotDecommission";
import { hostPlacementLabel } from "@/app/lib/control-plane/presentation";
import { slotOwnerAccountId } from "@/app/lib/control-plane/presentation";
import { State } from "@/app/components/admin/ControlPlanePresentation";
import { stateExplanation } from "@/app/lib/control-plane/explanations";
import { classifyRunnerUpdate } from "@/app/lib/control-plane/runner-update-status";
import { readSlotStorage } from "@/app/lib/control-plane/slot-storage";
import { vpsProviderLabel } from "@/app/lib/control-plane/vps-providers";
import { vpsCapacityCapLabel, vpsHostSlotCounts } from "@/app/lib/control-plane/vps-inventory-query";
import type {
    HostingAdminHostResources,
    HostingAdminVpsHost,
    HostingServerResources,
} from "@/app/lib/control-plane/types";
import type { HostingRegionPayload } from "../../../../supabase/functions/_shared/hosting-regions";
import { AlertTriangle, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

type DiskPressure = {
    level: "normal" | "warning" | "critical";
    usedPercent: number;
};

type VpsHostInventoryProps = {
    liveDataPending?: boolean;
    billingPending?: boolean;
    billingUnavailable?: boolean;
    onRefresh?: () => void;
    hosts: HostingAdminVpsHost[];
    ownerLabels?: Readonly<Record<string, string>>;
    runnerTargetSourceCommit: string | null;
    // Stored catalog placements that name each host's regions; null when the catalog could not be read.
    regionCatalog?: readonly HostingRegionPayload[] | null;
};

const SUMMARY_GRID = "grid-cols-2 @min-[70rem]:grid-cols-[minmax(0,12fr)_minmax(0,7fr)_minmax(0,15fr)_minmax(0,12fr)_minmax(0,8fr)_minmax(0,12fr)_2.5rem] [&>*]:min-w-0 [overflow-wrap:anywhere]";
const SLOT_GRID = "grid-cols-2 @min-[45rem]:grid-cols-[minmax(0,10fr)_minmax(0,20fr)_minmax(0,11fr)_minmax(0,13fr)_minmax(0,13fr)_minmax(0,8fr)] [&>*]:min-w-0 [overflow-wrap:anywhere]";
const SUMMARY_LABEL = "before:mb-2 before:block before:text-[0.62rem] before:uppercase before:text-foreground-dim before:content-[attr(data-label)] @min-[70rem]:before:hidden";
/** A host's row identity: a service name is unique only within its provider, as `VpsView` joins billing. */
function hostKey(host: HostingAdminVpsHost): string {
    return `${host.provider}:${host.name}`;
}

const SLOT_LABEL = "before:mb-2 before:block before:text-[0.58rem] before:uppercase before:text-foreground-dim before:content-[attr(data-label)] @min-[45rem]:before:hidden";

export function VpsHostInventory({
    hosts,
    ownerLabels,
    liveDataPending = false,
    billingPending = liveDataPending,
    billingUnavailable = false,
    onRefresh,
    runnerTargetSourceCommit,
    regionCatalog = null,
}: VpsHostInventoryProps) {
    const [expandedHost, setExpandedHost] = useState<string | null>(null);
    const idPrefix = useId();

    if (hosts.length === 0) {
        return <div className="mt-6 border border-white/10 bg-surface px-6 py-12 text-center text-sm text-foreground-muted">No registered VPS hosts.</div>;
    }

    return (
        <div className="mt-6 @container border border-white/10 bg-surface">
            <div role="table" aria-label="VPS host inventory" className="w-full min-w-0">
                <div role="rowgroup">
                    <div role="row" className={`hidden @min-[70rem]:grid ${SUMMARY_GRID} gap-x-4 border-b border-l-2 border-white/10 border-l-transparent px-4 py-3 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-foreground-muted`}>
                        <span role="columnheader">Host</span>
                        <span role="columnheader">Capacity</span>
                        <span role="columnheader">Slots</span>
                        <span role="columnheader">System</span>
                        <span role="columnheader">Billing</span>
                        <span role="columnheader">Runner</span>
                        <span role="columnheader" className="sr-only">Details</span>
                    </div>
                </div>
                <div role="presentation" className="divide-y divide-white/10">
                    {hosts.map((host, index) => {
                        const expanded = expandedHost === hostKey(host);
                        const panelId = `${idPrefix}-host-${index}`;
                        const pressure = diskPressureLevel(host.resources);
                        return (
                            <section role="rowgroup"
                                key={hostKey(host)}
                                className={pressure?.level === "critical"
                                    ? "border-l-2 border-crimson"
                                    : pressure?.level === "warning"
                                        ? "border-l-2 border-amber-400"
                                        : "border-l-2 border-transparent"}
                            >
                                <div role="row" className={`grid ${SUMMARY_GRID} items-center gap-x-4 gap-y-4 px-4 py-3 hover:bg-white/[0.025]`}>
                                    <div role="cell" data-label="Host" className={SUMMARY_LABEL}><HostIdentity host={host} regionCatalog={regionCatalog} /></div>
                                    <div role="cell" data-label="Capacity" className={SUMMARY_LABEL}><CapacitySummary host={host} /></div>
                                    <div role="cell" data-label="Slots" className={SUMMARY_LABEL}><SlotSummary host={host} ownerLabels={ownerLabels} /></div>
                                    <div role="cell" data-label="System" className={SUMMARY_LABEL}>
                                        <SystemSummary resources={host.resources} pending={liveDataPending} />
                                        {host.liveData?.status === "unavailable" && <p className="mt-1 text-xs text-amber-300">
                                            {host.liveData.reason === "timeout" ? "Live readings timed out." : "Some live readings are unavailable."}
                                        </p>}
                                    </div>
                                    <div role="cell" data-label="Billing" className={SUMMARY_LABEL}>
                                        <p className="text-xs font-semibold text-foreground">{billingPending ? "Loading…" : billingUnavailable ? "Unavailable" : formatVpsCost(host.cost)}</p>
                                        {!billingPending && !billingUnavailable && <p className="mt-1 text-xs text-foreground-muted">{formatVpsRenewal(host)}</p>}
                                    </div>
                                    <div role="cell" data-label="Runner" className={SUMMARY_LABEL}><RunnerOnboardingStatus
                                        compact
                                        onRefresh={onRefresh}
                                        provider={host.provider}
                                        serviceName={host.name}
                                        runningServers={host.runningServers}
                                        targetSourceCommit={runnerTargetSourceCommit}
                                        onboarding={host.runnerOnboarding}
                                        update={host.runnerUpdate ?? null}
                                    /></div>
                                    <div role="cell" className="col-span-2 justify-self-end @min-[70rem]:col-span-1"><button
                                        type="button"
                                        aria-expanded={expanded}
                                        aria-controls={panelId}
                                        aria-label={`${expanded ? "Collapse" : "Expand"} details for ${host.name}`}
                                        onClick={() => setExpandedHost(expanded ? null : hostKey(host))}
                                        className="flex size-10 items-center justify-center border-l border-white/10 text-gold outline-none transition-colors hover:bg-gold/10 focus-visible:ring-2 focus-visible:ring-gold"
                                    >
                                        <ChevronDown aria-hidden="true" className={`size-5 transition-transform ${expanded ? "rotate-180" : "-rotate-90"}`} />
                                    </button></div>
                                </div>
                                {expanded && <ExpandedHost id={panelId} host={host} ownerLabels={ownerLabels} runnerTargetSourceCommit={runnerTargetSourceCommit} pending={liveDataPending} onRefresh={onRefresh} />}
                            </section>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

export function diskPressureLevel(resources: HostingAdminHostResources | null): DiskPressure | null {
    if (!resources) return null;
    const { diskUsedBytes: used, diskFreeBytes: free, diskTotalBytes: total } = resources;
    if (![used, free, total].every((value) => Number.isSafeInteger(value) && value >= 0) || total === 0) return null;
    const usedPercent = Math.min(100, Math.floor((used / total) * 100));
    return {
        usedPercent,
        level: pressureLevel(usedPercent),
    };
}

function pressureLevel(usedPercent: number): DiskPressure["level"] {
    return usedPercent >= 90 ? "critical" : usedPercent >= 80 ? "warning" : "normal";
}

function diskTone(level: DiskPressure["level"]) {
    return level === "critical" ? "text-red-200" : level === "warning" ? "text-amber-300" : "text-foreground-muted";
}

/** Shows a host's name and its stored-catalog regions, country and zone. */
function HostIdentity({ host, regionCatalog }: { host: HostingAdminVpsHost; regionCatalog: readonly HostingRegionPayload[] | null }) {
    const placement = `${vpsProviderLabel(host.provider)} · ${hostPlacementLabel(host, regionCatalog)}`;
    return <div className="min-w-0"><p className="truncate font-mono text-xs text-foreground" title={host.name}>{host.name}</p><p className="mt-1 truncate text-xs text-foreground-muted" title={placement}>{placement}</p></div>;
}

function CapacitySummary({ host }: { host: HostingAdminVpsHost }) {
    const slots = vpsHostSlotCounts(host);
    const caps = vpsCapacityCapLabel(slots.capped);
    return <div className="max-w-32">
        <dl aria-label={`${slots.totalSlots} total slots, ${slots.takenSlots} taken, ${host.runningServers} running, ${slots.allocatableSlots} free`} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
            <dt className="text-foreground-muted">Total</dt><dd className="font-semibold text-foreground">{slots.totalSlots}</dd>
            <dt className="text-foreground-muted">Taken</dt><dd className="font-semibold text-foreground">{slots.takenSlots}</dd>
            <dt className="text-foreground-muted">Running</dt><dd className="font-semibold text-foreground">{host.runningServers}</dd>
            <dt className="text-foreground-muted">Free</dt><dd className="font-semibold text-foreground">{slots.allocatableSlots}</dd>
        </dl>
        {caps && <p className="mt-1 text-xs text-foreground-muted">{caps}</p>}
    </div>;
}

type OwnerLabels = VpsHostInventoryProps["ownerLabels"];

function slotOwnerLabel(slot: HostingAdminVpsHost["occupiedSlots"][number], labels: OwnerLabels) {
    const accountId = slotOwnerAccountId(slot);
    return (accountId === null ? undefined : labels?.[accountId]) ?? slot.ownerDiscordUserId;
}

function SlotSummary({ host, ownerLabels }: { host: HostingAdminVpsHost; ownerLabels: OwnerLabels }) {
    const slots = Array.isArray(host.occupiedSlots) ? host.occupiedSlots : [];
    return <ul className="space-y-1 text-[0.625rem] leading-4">
        {slots.map((slot) => {
            const label = `${slotOwnerLabel(slot, ownerLabels)} (${slot.displayName})`;
            return <li key={`${slot.slotIndex}:${slot.serverId}`} className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${(slot.fleetStatus ?? slot.operationState) === "running" ? "bg-emerald-400" : "bg-white/30"}`} /><Link href={`/admin/control-plane?view=server&serverId=${encodeURIComponent(slot.serverId)}`} className="min-w-0 break-words font-medium text-foreground hover:text-gold hover:underline" title={label}>{label}</Link></li>;
        })}
        {host.availableServers > 0 && <li className="flex items-center gap-2 text-foreground-dim"><span aria-hidden="true" className="size-2 rounded-full bg-white/20" />{host.availableServers} available</li>}
    </ul>;
}

function SystemSummary({ resources, pending }: { resources: HostingAdminHostResources | null; pending: boolean }) {
    const pressure = diskPressureLevel(resources);
    if (!resources || !pressure) return <StateBadge value={pending ? "loading" : "unavailable"} />;
    const alert = pressure.level !== "normal";
    return <dl className="space-y-1 text-xs text-foreground-muted">
        <div className="flex gap-2" title="CPU time used across all host CPUs during a short sample. Excludes idle time, I/O waits and time taken by the hypervisor."><dt>CPU</dt><dd>{resources.cpuPercent.toFixed(1)}%</dd></div>
        <div className="flex gap-2"><dt>Mem</dt><dd>{formatStorageBytes(resources.memoryUsedBytes)} / {formatStorageBytes(resources.memoryTotalBytes)}</dd></div>
        <div className={`flex items-center gap-2 ${diskTone(pressure.level)}`} aria-label={`Disk ${pressure.level}: ${pressure.usedPercent}% used, ${formatStorageBytes(resources.diskFreeBytes)} free`}>
            {alert && <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />}
            <dt>Disk</dt><dd className={alert ? "font-semibold" : undefined}>{pressure.usedPercent}%{alert && ` · ${formatStorageBytes(resources.diskFreeBytes)} free`}</dd>
        </div>
    </dl>;
}

function ExpandedHost({ id, host, ownerLabels, runnerTargetSourceCommit, pending, onRefresh }: { pending: boolean; id: string; host: HostingAdminVpsHost; ownerLabels: OwnerLabels; runnerTargetSourceCommit: string | null; onRefresh?: () => void }) {
    const slots = Array.isArray(host.occupiedSlots) ? host.occupiedSlots : [];
    return (
        <div role="row" className="min-w-0">
            <div id={id} role="cell" aria-colspan={7} className="border-t border-white/10 bg-black/10">
                <div role="region" aria-label={`Details for ${host.name}`}>
                    {slots.length > 0 ? <div role="table" aria-label={`Occupied slots for ${host.name}`}>
                        <div role="rowgroup">
                            <div role="row" className={`hidden @min-[45rem]:grid ${SLOT_GRID} justify-center gap-x-4 border-b border-white/10 px-6 py-2 font-label text-[0.58rem] font-semibold uppercase tracking-[0.1em] text-foreground-dim`}>
                                <span role="columnheader">Slot / UDP</span><span role="columnheader">Player / Server</span><span role="columnheader">CPU</span><span role="columnheader">Memory</span><span role="columnheader">Storage</span><span role="columnheader">Status</span>
                            </div>
                        </div>
                        <div role="rowgroup" className="divide-y divide-white/10">
                            {slots.map((slot) => <div role="row" key={`${slot.slotIndex}:${slot.serverId}`} className={`grid ${SLOT_GRID} items-center justify-center gap-x-4 gap-y-4 px-6 py-2.5 text-xs`}>
                                <div role="cell" data-label="Slot / UDP" className={SLOT_LABEL}><p className="font-label font-semibold uppercase tracking-[0.08em] text-gold">Slot {slot.slotIndex + 1} · UDP {slot.gamePort}</p></div>
                                <div role="cell" data-label="Player / Server" className={SLOT_LABEL}><p className="truncate font-semibold text-foreground" title={slotOwnerLabel(slot, ownerLabels)}>{slotOwnerLabel(slot, ownerLabels)}</p><Link href={`/admin/control-plane?view=server&serverId=${encodeURIComponent(slot.serverId)}`} className="block truncate font-mono text-[0.62rem] text-foreground-muted hover:text-gold hover:underline" title={slot.displayName}>{slot.displayName}</Link></div>
                                <div role="cell" data-label="CPU" className={SLOT_LABEL}><p className="text-foreground-muted">{pending ? "Loading…" : formatCpu(slot.resources)}</p></div>
                                <div role="cell" data-label="Memory" className={SLOT_LABEL}><p className="text-foreground-muted">{pending ? "Loading…" : formatMemory(slot.resources)}</p></div>
                                <div role="cell" data-label="Storage" className={SLOT_LABEL}><SlotStorage storage={slot.storage} pending={pending} /></div>
                                <div role="cell" data-label="Status" className={SLOT_LABEL}>{slot.fleetStatus === undefined ? <StateBadge value={slot.operationState} /> : <State value={slot.operationState} fleetStatus={slot.fleetStatus} />}</div>
                            </div>)}
                        </div>
                    </div> : <p className="px-6 py-4 text-xs text-foreground-muted">No occupied slots.</p>}
                    <VpsSlotCapacityRaise host={host} onRefresh={onRefresh} />
                    <VpsSlotDecommission host={host} onRefresh={onRefresh} />
                    <HostDetailFooter host={host} runnerTargetSourceCommit={runnerTargetSourceCommit} />
                </div>
            </div>
        </div>
    );
}

function SlotStorage({ storage: value, pending }: { storage: unknown; pending: boolean }) {
    const storage = readSlotStorage(value);
    if (pending || storage === null) return <p className="text-foreground-muted">{pending ? "Loading…" : "Unknown"}</p>;
    const level = storage.quotaBytes === null ? "normal"
        : pressureLevel(storage.quotaBytes === 0 ? 100 : Math.floor(storage.usedBytes / storage.quotaBytes * 100));
    return <p className={diskTone(level)} title="Managed slot files / effective quota (slot share, server limit and available disk space).">
        {formatStorageBytes(storage.usedBytes)}{storage.quotaBytes !== null && ` / ${formatStorageBytes(storage.quotaBytes)}`}
    </p>;
}

function HostDetailFooter({ host, runnerTargetSourceCommit }: { host: HostingAdminVpsHost; runnerTargetSourceCommit: string | null }) {
    const resources = host.resources;
    const runnerSource = host.runnerOnboarding?.sourceCommit;
    const latestUpdate = host.runnerUpdate;
    const updateStatus = classifyRunnerUpdate(latestUpdate);
    return <div className="flex flex-wrap gap-x-5 gap-y-1 [overflow-wrap:anywhere] [&>span]:min-w-0 border-t border-white/10 px-6 py-2.5 text-[0.68rem] text-foreground-muted">
        {resources && <>
            <span>Disk {formatStorageBytes(resources.diskUsedBytes)} used / {formatStorageBytes(resources.diskFreeBytes)} free</span>
            <span>Uptime {formatUptime(resources.uptimeSeconds)}</span>
            <span>Observed <LocalDateTime value={resources.observedAt} /></span>
        </>}
        <span>Expires <LocalDateTime value={host.expirationDate} empty="Unknown" /></span>
        <span>Auto-renew {host.autoRenew === true ? "enabled" : host.autoRenew === false ? "disabled" : "unknown"}</span>
        {runnerSource && <span title={runnerSource}>Runner {runnerSource.slice(0, 12)}</span>}
        {runnerTargetSourceCommit && <span title={runnerTargetSourceCommit}>Target {runnerTargetSourceCommit.slice(0, 12)}</span>}
        {latestUpdate && updateStatus && <span title={`${updateStatus.explanation} ${latestUpdate.priorSourceCommit} → ${latestUpdate.targetSourceCommit}`}>
            Latest update {updateStatus.label}
            {updateStatus.progressStage !== null && ` · ${humanize(updateStatus.progressStage)}`}
            {" · "}{latestUpdate.priorSourceCommit.slice(0, 8)} → {latestUpdate.targetSourceCommit.slice(0, 8)}
            {latestUpdate.errorCode ? ` · ${latestUpdate.errorCode}` : ""}
        </span>}
    </div>;
}

function StateBadge({ value }: { value: string }) {
    const good = ["running", "succeeded", "validated", "available", "healthy"].includes(value);
    const bad = ["failed", "degraded", "revoked", "rejected", "cancelled", "unavailable"].includes(value);
    const label = value === "suspended" ? "Suspended (sleeping or hold)" : value;
    const explanation = value === "suspended" ? "This inventory does not include desired state. Open the server for its current sleep or hold status." : stateExplanation(value);
    return <span title={explanation} aria-label={`${label}: ${explanation}`} className={`inline-flex w-fit cursor-help border px-2 py-1 font-label text-[0.58rem] font-semibold uppercase tracking-[0.08em] ${good ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : bad ? "border-crimson/30 bg-crimson/10 text-red-200" : "border-gold/25 bg-gold/8 text-gold"}`}>{label}</span>;
}

function formatVpsCost(cost: HostingAdminVpsHost["cost"]) {
    if (!cost) return "Unknown";
    const amount = new Intl.NumberFormat("en", { style: "currency", currency: cost.currencyCode }).format(cost.priceInMicrocents / 100_000_000);
    const cadence = cost.interval === 1 && cost.duration === "P1M" ? "month" : cost.interval === 1 && cost.duration === "P1Y" ? "year" : `${cost.interval} × ${cost.duration}`;
    return `${amount} / ${cadence}`;
}

function formatVpsRenewal(host: HostingAdminVpsHost) {
    if (host.autoRenew === false) return "Won't Renew";
    if (host.autoRenew !== true) return "Renewal unknown";
    const date = host.expirationDate === null ? null : new Date(host.expirationDate);
    if (!date || !Number.isFinite(date.valueOf())) return "Renewal date unknown";
    return `Renews ${new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric",
    }).format(date)}`;
}

function formatCpu(resources: HostingServerResources | null | undefined) {
    return resources ? `${resources.cpuVcpus.toFixed(2)} / ${resources.cpuLimitVcpus.toFixed(0)} vCPUs` : "Unavailable";
}

function formatMemory(resources: HostingServerResources | null | undefined) {
    return resources ? `${formatStorageBytes(resources.memoryUsedBytes)} / ${formatStorageBytes(resources.memoryLimitBytes)}` : "Unavailable";
}

function formatStorageBytes(value: number) {
    return value >= 1_073_741_824 ? `${(value / 1_073_741_824).toFixed(1)} GiB` : value >= 1_048_576 ? `${(value / 1_048_576).toFixed(1)} MiB` : `${Math.round(value / 1024)} KiB`;
}

function formatUptime(seconds: number) {
    const days = Math.floor(seconds / 86_400);
    const hours = Math.floor((seconds % 86_400) / 3_600);
    return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
}

function humanize(value: string) {
    return value.replaceAll("-", " ").replace(/\b\w/gu, (letter) => letter.toUpperCase());
}
