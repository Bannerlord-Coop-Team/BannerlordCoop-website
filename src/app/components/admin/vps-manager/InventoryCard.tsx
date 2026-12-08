"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { joinRegistration, type RegisteredVps } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus, VpsBilling } from "@/app/lib/vps-manager/types";
import type { FollowState } from "@/app/lib/vps-manager/vps-action-follow";
import type { Registration } from "../../../../../supabase/functions/_shared/registered-vps-inventory";
import { ReadCard } from "./ReadCard";
import { Amount, cellClass, cycleLabel, LivePollingStopped, specsText, TableHead, tableClass, vpsRegionLabel } from "./presentation";
import { controlPlaneHostsRead, inventoryRead } from "./read-definitions";
import { useInventoryFollows, type StartFollow } from "./use-inventory-follows";
import { mergeReads, useReads } from "./use-reads";
import { useVpsRowActions, VpsActionButtons, VpsActionPanelRow } from "./VpsActions";

const COLUMNS = ["VPS", "Control plane", "Region", "IPv4", "Specs", "Status", "Price", "Next renewal", "Auto-renew", "Cancellation", "Actions"];

/** One provider's VPSs with billing, whether the CP has registered each (INV1, INV2), and their lifecycle actions (TRM1–TRM5, none under
 * read-only, PRV3); re-read every 30 s while any VPS is reinstalling, also one this page did not start, or a row follows an action (UI4). */
export function InventoryCard({ provider, readOnly }: { provider: ProviderStatus; readOnly: boolean }) {
    const inventory = useReads([inventoryRead(provider)]);
    const hosts = useReads([controlPlaneHostsRead]);
    const { sources, refresh } = mergeReads(inventory, hosts);
    const [list] = inventory.data;
    const [hostList] = hosts.data;
    const { expired, follows, start } = useInventoryFollows(provider, list?.items, inventory.refresh);

    return (
        <ReadCard title={`${provider.displayName} inventory`} sources={sources} onRefresh={refresh}>
            {expired && <LivePollingStopped subject="the VPSs" />}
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
                            {joinRegistration(list.items, hostList).map((row) => (
                                <VpsRow key={row.vps.id} provider={provider} row={row} readOnly={readOnly} follow={follows.get(row.vps.id)} start={start} />
                            ))}
                        </tbody>
                    </table>
                    {list.items.length === 0 && <Empty>The vendor lists no VPSs.</Empty>}
                </div>
            )}
        </ReadCard>
    );
}

/** One VPS row, and below it the row's open action form and action progress. */
function VpsRow({ provider, row, readOnly, follow, start }: { provider: ProviderStatus; row: RegisteredVps; readOnly: boolean; follow: FollowState | undefined; start: StartFollow }) {
    const { vps } = row;
    const { billing } = vps;
    const actions = useVpsRowActions({ provider, row, readOnly, startFollow: start });
    return (
        <>
            <tr aria-busy={actions.busy}>
                <td className={cellClass}><div>{vps.name}</div><div className="font-mono text-xs text-foreground-muted">{vps.id}</div></td>
                <td className={cellClass}><RegistrationCell registration={row.registration} /></td>
                <td className={cellClass}>{vpsRegionLabel(vps.region)}</td>
                <td className={`${cellClass} font-mono text-xs`}>{vps.ipv4 ?? "—"}</td>
                <td className={`${cellClass} text-xs`}>{[specsText(vps), vps.planId].filter(Boolean).join(" — ")}</td>
                <td className={cellClass}>{vps.status}</td>
                <td className={cellClass}><PriceCell billing={billing} /></td>
                <td className={cellClass}><LocalDateTime value={billing.nextRenewalAt} empty="Unknown" /></td>
                <td className={cellClass}>{nullableFlagLabel(billing.autoRenew, "On", "Off")}</td>
                <td className={cellClass}>{nullableFlagLabel(billing.cancellationPending, "Pending", "None")}</td>
                <td className={cellClass}><VpsActionButtons actions={actions} /></td>
            </tr>
            <VpsActionPanelRow provider={provider} row={row} actions={actions} follow={follow} colSpan={COLUMNS.length} />
        </>
    );
}

/** Whether the CP has registered this VPS (INV2); unknown until the CP host list has loaded. */
function RegistrationCell({ registration }: { registration: Registration }) {
    if (registration === "unknown") return <>Unknown</>;
    if (registration === "unregistered") return <span className="text-amber-300">Not registered</span>;
    return <>Registered ({registration.occupiedSlots} occupied)</>;
}

/** The recurring price and cycle, or "Unknown" when the vendor and price table give none. */
function PriceCell({ billing }: { billing: VpsBilling }) {
    if (billing.price === null) return <>Unknown</>;
    return <><Amount microcents={billing.price.amountMicrocents} manual={billing.source === "manual"} /> / {cycleLabel(billing.cycle)}</>;
}

/** Renders a nullable vendor flag. */
function nullableFlagLabel(value: boolean | null, onText: string, offText: string): string {
    if (value === null) return "Unknown";
    return value ? onText : offText;
}
