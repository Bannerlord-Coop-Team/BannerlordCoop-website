"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { joinRegistration, type RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ControlPlaneHost, ProviderStatus, Vps, VpsBilling } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { controlPlaneHostsRead, inventoryRead } from "./read-definitions";
import { Amount, cellClass, cycleLabel, TableHead, tableClass, vpsRegionLabel } from "./presentation";
import { mergeReads, useReads } from "./use-reads";

const COLUMNS = ["VPS", "Control plane", "Region", "IPv4", "Specs", "Status", "Price", "Next renewal", "Auto-renew", "Cancellation"];

/** One provider's VPSs with billing and whether the CP has registered each (INV1, INV2). */
export function InventoryCard({ provider }: { provider: ProviderStatus }) {
    const inventory = useReads([inventoryRead(provider)]);
    const hosts = useReads([controlPlaneHostsRead]);
    const { sources, refresh } = mergeReads(inventory, hosts);
    const [list] = inventory.data;
    const [hostList] = hosts.data;

    return (
        <ReadCard title={`${provider.displayName} inventory`} sources={sources} onRefresh={refresh}>
            {list && !list.complete && (
                <p className="mb-3 text-sm text-amber-300">
                    The vendor listed {list.listedCount} VPSs; {list.listedCount - list.items.length} without a usable id are not shown.
                </p>
            )}
            {list && (
                <div className="overflow-x-auto">
                    <table className={tableClass}>
                        <TableHead columns={COLUMNS} />
                        <tbody className="divide-y divide-white/10">
                            {registrationRows(list.items, hostList).map((row) => <VpsRow key={row.vps.id} row={row} hostsKnown={hostList !== undefined} />)}
                        </tbody>
                    </table>
                    {list.items.length === 0 && <Empty>The vendor lists no VPSs.</Empty>}
                </div>
            )}
        </ReadCard>
    );
}

/** Joins the inventory with CP hosts once they load; before that every row's registration is unknown. */
function registrationRows(items: readonly Vps[], hosts: readonly ControlPlaneHost[] | undefined): RegisteredVps[] {
    if (hosts === undefined) return items.map((vps) => ({ vps, controlPlaneHost: null }));
    return joinRegistration(items, hosts);
}

/** One VPS row. */
function VpsRow({ row, hostsKnown }: { row: RegisteredVps; hostsKnown: boolean }) {
    const { vps } = row;
    const { billing } = vps;
    return (
        <tr>
            <td className={cellClass}><div>{vps.name}</div><div className="font-mono text-xs text-foreground-muted">{vps.id}</div></td>
            <td className={cellClass}><RegistrationCell host={row.controlPlaneHost} hostsKnown={hostsKnown} /></td>
            <td className={cellClass}>{vpsRegionLabel(vps.region)}</td>
            <td className={`${cellClass} font-mono text-xs`}>{vps.ipv4 ?? "—"}</td>
            <td className={`${cellClass} text-xs`}>{specsLabel(vps)}</td>
            <td className={cellClass}>{vps.status}</td>
            <td className={cellClass}><PriceCell billing={billing} /></td>
            <td className={cellClass}><LocalDateTime value={billing.nextRenewalAt} empty="Unknown" /></td>
            <td className={cellClass}>{nullableFlagLabel(billing.autoRenew, "On", "Off")}</td>
            <td className={cellClass}>{nullableFlagLabel(billing.cancellationPending, "Pending", "None")}</td>
        </tr>
    );
}

/** Whether the CP has registered this VPS (INV2); unknown until the CP host list has loaded. */
function RegistrationCell({ host, hostsKnown }: { host: ControlPlaneHost | null; hostsKnown: boolean }) {
    if (!hostsKnown) return <>Unknown</>;
    if (host === null) return <span className="text-amber-300">Not registered</span>;
    return <>Registered ({host.occupiedSlots} occupied)</>;
}

/** The recurring price and cycle, or "Unknown" when the vendor and price table give none. */
function PriceCell({ billing }: { billing: VpsBilling }) {
    if (billing.price === null) return <>Unknown</>;
    return <><Amount microcents={billing.price.amountMicrocents} manual={billing.source === "manual"} /> / {cycleLabel(billing.cycle)}</>;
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
function nullableFlagLabel(value: boolean | null, onText: string, offText: string): string {
    if (value === null) return "Unknown";
    return value ? onText : offText;
}
