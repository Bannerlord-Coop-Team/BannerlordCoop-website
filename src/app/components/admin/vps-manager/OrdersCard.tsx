"use client";

import { useState } from "react";
import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import { unsettledOrderRefs } from "@/app/lib/vps-manager/orders";
import type { Order, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { hostKeysRead, inventoryRead, ordersRead } from "./read-definitions";
import { actionButtonClass, CardTable, cellClass, enumLabel, HostKeyList, LivePollingStopped } from "./presentation";
import { useLivePolling } from "./use-live-polling";
import { mergeReads, useOnDemandRead, useReads } from "./use-reads";

const COLUMNS = ["Order", "Name", "Plan", "Region", "Status", "Created", "Invoice", "VPS"];
// The inventory's IPv4 per VPS id; undefined while the inventory is unread.
type IPv4s = ReadonlyMap<string, string | null> | undefined;

/** The orders one provider's vendor still reports (ORD4), re-read with the inventory by the live poll while any is unsettled (UI4),
 * with each ready order's VPS id, IPv4 from the inventory and host key for CP onboarding (ORD5). */
export function OrdersCard({ provider }: { provider: ProviderStatus }) {
    const orders = useReads([ordersRead(provider)]);
    const inventory = useReads([inventoryRead(provider)]);
    const { sources, refresh } = mergeReads(orders, inventory);
    const [list] = orders.data;
    const [vpsList] = inventory.data;
    const ipv4Of: IPv4s = vpsList === undefined ? undefined : new Map(vpsList.items.map((vps) => [vps.id, vps.ipv4]));
    // Any change in the unsettled orders, such as a new order, starts a new live poll.
    const unsettledRefs = unsettledOrderRefs(list?.items ?? []);
    const { expired, limitMinutes } = useLivePolling(unsettledRefs.length > 0, async () => {
        // The inventory after the orders, so the tick that sees an order ready also lists its VPS and IPv4 (ORD5).
        await orders.refresh();
        await inventory.refresh();
    }, unsettledRefs.join(" "));

    return (
        <ReadCard title={`${provider.displayName} orders`} sources={sources} onRefresh={refresh}>
            {expired && <LivePollingStopped subject="the orders" limitMinutes={limitMinutes} />}
            <CardTable columns={COLUMNS}>
                {list?.items.map((order) => <OrderRow key={order.orderRef} provider={provider} order={order} ipv4Of={ipv4Of} />)}
            </CardTable>
            {list?.items.length === 0 && <Empty>The vendor reports no open orders.</Empty>}
        </ReadCard>
    );
}

/** One order; an order awaiting payment names its invoice, payable from the Costs tab (ORD4, BIL3), and any order its VPS. */
function OrderRow({ provider, order, ipv4Of }: { provider: ProviderStatus; order: Order; ipv4Of: IPv4s }) {
    return (
        <tr>
            <td className={`${cellClass} font-mono text-xs`}>{order.orderRef}</td>
            <td className={cellClass}>{order.name ?? "—"}</td>
            <td className={`${cellClass} font-mono text-xs`}>{order.planId ?? "—"}</td>
            <td className={cellClass}>{order.regionId ?? "—"}</td>
            <td className={cellClass}>{enumLabel(order.status)}</td>
            <td className={cellClass}><LocalDateTime value={order.createdAt} empty="Unknown" /></td>
            <td className={`${cellClass} font-mono text-xs`}>{order.invoiceId ?? "—"}</td>
            <td className={cellClass}><OrderVpsCell provider={provider} order={order} ipv4Of={ipv4Of} /></td>
        </tr>
    );
}

/** A ready order's VPS with IPv4 and host key (ORD5), else the VPS id the vendor reports. */
function OrderVpsCell({ provider, order, ipv4Of }: { provider: ProviderStatus; order: Order; ipv4Of: IPv4s }) {
    if (order.status !== "ready" || order.vpsId === null) return <span className="font-mono text-xs">{order.vpsId ?? "—"}</span>;
    return <OrderVps provider={provider} vpsId={order.vpsId} ipv4={ipv4Text(ipv4Of, order.vpsId)} sshKeyApplied={order.sshKeyApplied} />;
}

/** A ready order's IPv4 as the inventory lists it, not listed yet, or unknown while the inventory is unread (ORD5). */
function ipv4Text(ipv4Of: IPv4s, vpsId: string): string {
    if (ipv4Of === undefined) return "IPv4 unknown (inventory not read)";
    return ipv4Of.get(vpsId) ?? "IPv4 not listed yet";
}

/** A ready order's VPS: vendor id, IPv4, and the host key scanned on request, marked unverified (ORD5). */
function OrderVps({ provider, vpsId, ipv4, sshKeyApplied }: { provider: ProviderStatus; vpsId: string; ipv4: string; sshKeyApplied: boolean }) {
    const [scan, setScan] = useState(false);
    const hostKeys = useOnDemandRead(hostKeysRead(provider, vpsId), scan);

    return (
        <div className="grid gap-1 text-xs">
            <span className="font-mono">{vpsId}</span>
            <span className="font-mono">{ipv4}</span>
            {!sshKeyApplied && <span className="text-amber-300">Fleet SSH key not applied; reinstall it from the Inventory tab.</span>}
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
