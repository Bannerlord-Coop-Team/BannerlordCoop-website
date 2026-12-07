"use client";

import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { joinRegistration, type RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { CpHost, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { cpHostsRead, inventoryRead } from "./read-definitions";
import { Amount, cellClass, cycleLabel, tableClass, tableHeadClass, vpsRegionLabel } from "./presentation";
import { useReads, useVpsReadDependencies } from "./use-reads";

/** One provider's VPSs with billing and whether the CP has registered each (INV1, INV2). */
export function InventoryCard({ provider }: { provider: ProviderStatus }) {
    const dependencies = useVpsReadDependencies();
    const inventory = useReads([inventoryRead(dependencies, provider)]);
    const cpHosts = useReads([cpHostsRead(dependencies)]);
    const [list] = inventory.data;
    const [hosts] = cpHosts.data;
    const refresh = () => {
        inventory.refresh();
        cpHosts.refresh();
    };

    return (
        <ReadCard title={`${provider.displayName} inventory`} sources={[...inventory.sources, ...cpHosts.sources]} onRefresh={refresh}>
            {list && !list.complete && (
                <p className="mb-3 text-sm text-amber-300">
                    The vendor listed {list.listedCount} VPSs; {list.listedCount - list.items.length} without a usable id are not shown.
                </p>
            )}
            {list && (
                <div className="overflow-x-auto">
                    <table className={tableClass}>
                        <thead className={tableHeadClass}>
                            <tr><th className={cellClass}>VPS</th><th className={cellClass}>Control plane</th><th className={cellClass}>Region</th><th className={cellClass}>IPv4</th><th className={cellClass}>Specs</th><th className={cellClass}>Status</th><th className={cellClass}>Price</th><th className={cellClass}>Next renewal</th><th className={cellClass}>Auto-renew</th><th className={cellClass}>Cancellation</th></tr>
                        </thead>
                        <tbody className="divide-y divide-white/10">
                            {registrationRows(list.items, hosts).map((row) => <VpsRow key={row.vps.id} row={row} cpKnown={hosts !== undefined} />)}
                        </tbody>
                    </table>
                    {list.items.length === 0 && <p className="py-6 text-center text-sm text-foreground-muted">The vendor lists no VPSs.</p>}
                </div>
            )}
        </ReadCard>
    );
}

/** Joins the inventory with CP hosts once they load; before that every row's registration is unknown. */
function registrationRows(items: readonly Vps[], hosts: readonly CpHost[] | undefined): RegisteredVps[] {
    return hosts === undefined ? items.map((vps) => ({ vps, cpHost: null })) : joinRegistration(items, hosts);
}

/** One VPS row; registration shows "Unknown" until the CP host list has loaded. */
function VpsRow({ row, cpKnown }: { row: RegisteredVps; cpKnown: boolean }) {
    const { vps } = row;
    const { billing } = vps;
    return (
        <tr>
            <td className={cellClass}><div>{vps.name}</div><div className="font-mono text-xs text-foreground-muted">{vps.id}</div></td>
            <td className={cellClass}>{!cpKnown ? "Unknown" : row.cpHost ? `Registered (${row.cpHost.occupiedSlots} occupied)` : <span className="text-amber-300">Not registered</span>}</td>
            <td className={cellClass}>{vpsRegionLabel(vps.region)}</td>
            <td className={`${cellClass} font-mono text-xs`}>{vps.ipv4 ?? "—"}</td>
            <td className={`${cellClass} text-xs`}>{specsLabel(vps)}</td>
            <td className={cellClass}>{vps.status}</td>
            <td className={cellClass}>{billing.price ? <><Amount microcents={billing.price.amountMicrocents} manual={billing.source === "manual"} /> / {cycleLabel(billing.cycle)}</> : "Unknown"}</td>
            <td className={cellClass}><LocalDateTime value={billing.nextRenewalAt} empty="Unknown" /></td>
            <td className={cellClass}>{yesNoUnknown(billing.autoRenew)}</td>
            <td className={cellClass}>{billing.cancellationPending === null ? "Unknown" : billing.cancellationPending ? "Pending" : "None"}</td>
        </tr>
    );
}

/** Summarises vCPU, RAM and disk, leaving out what the vendor does not report. */
function specsLabel(vps: Vps): string {
    const parts = [
        vps.vCpu === null ? null : `${vps.vCpu} vCPU`,
        vps.ramMiB === null ? null : `${Math.round(vps.ramMiB / 1024)} GiB RAM`,
        vps.diskGiB === null ? null : `${vps.diskGiB} GiB disk`,
    ].filter(Boolean);
    return [parts.join(" · ") || "Unknown", vps.planId].filter(Boolean).join(" — ");
}

/** Renders a nullable vendor flag. */
function yesNoUnknown(value: boolean | null): string {
    return value === null ? "Unknown" : value ? "On" : "Off";
}
