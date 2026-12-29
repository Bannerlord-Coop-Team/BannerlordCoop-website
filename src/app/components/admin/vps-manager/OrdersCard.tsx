"use client";

import { useState, type ReactNode } from "react";
import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { registrationLookupOrUnknown } from "@/app/lib/vps-manager/inventory-join";
import { readyWithoutFleetKey, suggestsFleetKeyReinstall, unsettledOrderRefs } from "@/app/lib/vps-manager/orders";
import type { Order, ProviderStatus, Vps } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { controlPlaneHostsRead, hostKeysRead, inventoryRead, ordersRead } from "./read-definitions";
import { actionButtonClass, CardTable, cellClass, enumLabel, HostKeyList, LivePollingStopped } from "./presentation";
import { useLivePolling } from "./use-live-polling";
import { mergeReads, useOnDemandRead, useReads, type CardReads } from "./use-reads";

const COLUMNS = ["Order", "Name", "Plan", "Region", "Status", "Created", "Invoice", "VPS"];

/** The orders one provider's vendor still reports (ORD4), re-read with the inventory by the live poll while any is unsettled (UI4);
 * a ready order adds its VPS id, IPv4 and host key (ORD5), and suggests a reinstall while its VPS was ordered without the fleet SSH key and is unregistered (ORD2). */
export function OrdersCard({ provider }: { provider: ProviderStatus }) {
    const orders = useReads([ordersRead(provider)]);
    const [list] = orders.data;
    const inventory = useReads([inventoryRead(provider)]);
    const [vpsList] = inventory.data;
    const inventoryLoading = inventory.sources.some((source) => source.isFetching);
    const keyReinstall = useFleetKeyReinstall(provider, list?.items ?? []);
    const { sources, refresh } = mergeReads(orders, inventory, keyReinstall);
    // Any change in the unsettled orders, such as a new order, starts a new live poll.
    const unsettledRefs = unsettledOrderRefs(list?.items ?? []);
    const { expired, limitMinutes } = useLivePolling(unsettledRefs.length > 0, async () => {
        // The inventory after the orders, so the tick that sees an order ready also lists its VPS and IPv4 (ORD5).
        // The CP host list is left out: the CP limits how often it may be read (read-definitions.ts).
        await orders.refresh();
        await inventory.refresh();
    }, unsettledRefs.join(" "));

    return (
        <ReadCard title={`${provider.displayName} orders`} sources={sources} onRefresh={refresh}>
            {expired && <LivePollingStopped subject="the orders" limitMinutes={limitMinutes} />}
            <CardTable columns={COLUMNS}>
                {list?.items.map((order) => (
                    <OrderRow key={order.orderRef} order={order}>
                        <OrderVpsCell provider={provider} order={order} ipv4Of={(vpsId) => ipv4Text(vpsList?.items, vpsId, inventoryLoading)}
                            suggestsReinstall={keyReinstall.suggestsReinstall} />
                    </OrderRow>
                ))}
            </CardTable>
            {list?.items.length === 0 && <Empty>The vendor reports no open orders.</Empty>}
        </ReadCard>
    );
}

/** Which ready orders suggest a reinstall for the fleet SSH key (ORD2), with the CP host read that decides it. */
function useFleetKeyReinstall(provider: ProviderStatus, orders: readonly Order[]): CardReads & { suggestsReinstall: (order: Order, vpsId: string) => boolean } {
    // Read only when a ready order was placed without the key, because the CP limits how often its host list may be read.
    const { data: [hostList], sources, refresh } = useReads(orders.some(readyWithoutFleetKey) ? [controlPlaneHostsRead] : []);
    const registrationOf = registrationLookupOrUnknown(hostList);
    return { sources, refresh, suggestsReinstall: (order, vpsId) => suggestsFleetKeyReinstall(order, registrationOf(provider.id, vpsId)) };
}

/** One order; an order awaiting payment names its invoice, payable from the Costs tab (ORD4, BIL3); `children` fill its VPS cell. */
function OrderRow({ order, children }: { order: Order; children: ReactNode }) {
    return (
        <tr>
            <td className={`${cellClass} font-mono text-xs`}>{order.orderRef}</td>
            <td className={cellClass}>{order.name ?? "—"}</td>
            <td className={`${cellClass} font-mono text-xs`}>{order.planId ?? "—"}</td>
            <td className={cellClass}>{order.regionId ?? "—"}</td>
            <td className={cellClass}>{enumLabel(order.status)}</td>
            <td className={cellClass}><LocalDateTime value={order.createdAt} empty="Unknown" /></td>
            <td className={`${cellClass} font-mono text-xs`}>{order.invoiceId ?? "—"}</td>
            <td className={cellClass}>{children}</td>
        </tr>
    );
}

/** A ready order's VPS with IPv4 and host key (ORD5), else the VPS id the vendor reports. */
function OrderVpsCell({ provider, order, ipv4Of, suggestsReinstall }: {
    provider: ProviderStatus; order: Order; ipv4Of: (vpsId: string) => string; suggestsReinstall: (order: Order, vpsId: string) => boolean;
}) {
    if (order.status !== "ready" || order.vpsId === null) return <span className="font-mono text-xs">{order.vpsId ?? "—"}</span>;
    return <OrderVps provider={provider} vpsId={order.vpsId} ipv4={ipv4Of(order.vpsId)} suggestReinstall={suggestsReinstall(order, order.vpsId)} />;
}

/** A ready order's IPv4 as the inventory lists it, else why it is not shown: loading, unread or not listed yet (ORD5). */
function ipv4Text(vpsList: readonly Vps[] | undefined, vpsId: string, loading: boolean): string {
    if (vpsList !== undefined) return vpsList.find((vps) => vps.id === vpsId)?.ipv4 ?? "IPv4 not listed yet";
    return loading ? "Loading IPv4…" : "IPv4 unknown (inventory not read)";
}

/** A ready order's VPS: vendor id, IPv4, the reinstall suggested for the fleet SSH key (ORD2), and the host key scanned on request, marked unverified (ORD5). */
function OrderVps({ provider, vpsId, ipv4, suggestReinstall }: { provider: ProviderStatus; vpsId: string; ipv4: string; suggestReinstall: boolean }) {
    const [scan, setScan] = useState(false);
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vpsId), scan);

    return (
        <div className="grid gap-1 text-xs">
            <span className="font-mono">{vpsId}</span>
            <span className="font-mono">{ipv4}</span>
            {suggestReinstall && <span className="text-amber-300">Ordered without the fleet SSH key; reinstall the VPS from the Inventory tab unless that was already done.</span>}
            {!scan && <button type="button" className={actionButtonClass} onClick={() => setScan(true)}>Scan host key</button>}
            {hostKeys.isFetching && <span role="status" className="text-foreground-muted">Scanning…</span>}
            {hostKeys.error && (
                <span role="alert" className="text-red-200">
                    {hostKeys.error.message} <button type="button" className="underline" onClick={() => void hostKeys.refetch()}>Retry</button>
                </span>
            )}
            {hostKeys.data && <HostKeyList hostKeys={hostKeys.data} />}
        </div>
    );
}
