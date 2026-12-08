"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { Order, ProviderStatus } from "@/app/lib/vps-manager/types";
import { hasUnsettledOrder } from "@/app/lib/vps-manager/vps-lifecycle";
import { actionButtonClass } from "./ActionForm";
import { ReadCard } from "./ReadCard";
import { inventoryRead, ordersRead } from "./read-definitions";
import { cellClass, TableHead, tableClass } from "./presentation";
import { useLivePolling } from "./use-action";
import { useReads, useVpsReadDependencies } from "./use-reads";

const COLUMNS = ["Order", "Name", "Plan", "Region", "Status", "Created", "Invoice", "VPS"];

/** The orders one provider's vendor still reports (ORD4), re-read every 30 s while any is unsettled (UI4),
 * with each ready order's VPS id, IPv4 and host key for CP onboarding (ORD5). */
export function OrdersCard({ provider }: { provider: ProviderStatus }) {
    const { data: [list], sources, refresh } = useReads([ordersRead(provider)]);
    const { expired } = useLivePolling(list !== undefined && hasUnsettledOrder(list.items), refresh);

    return (
        <ReadCard title={`${provider.displayName} orders`} sources={sources} onRefresh={refresh}>
            {expired && <p role="alert" className="mb-3 text-sm text-amber-300">Stopped re-reading after 30 minutes; the orders show their last state.</p>}
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {list?.items.map((order) => <OrderRow key={order.orderRef} provider={provider} order={order} />)}
                    </tbody>
                </table>
                {list?.items.length === 0 && <Empty>The vendor reports no open orders.</Empty>}
            </div>
        </ReadCard>
    );
}

/** One order; an order awaiting payment names its invoice, payable from the Costs tab (ORD4, BIL3). */
function OrderRow({ provider, order }: { provider: ProviderStatus; order: Order }) {
    return (
        <tr>
            <td className={`${cellClass} font-mono text-xs`}>{order.orderRef}</td>
            <td className={cellClass}>{order.name ?? "—"}</td>
            <td className={`${cellClass} font-mono text-xs`}>{order.planId ?? "—"}</td>
            <td className={cellClass}>{order.regionId ?? "—"}</td>
            <td className={cellClass}>{order.status.replaceAll("_", " ")}</td>
            <td className={cellClass}><LocalDateTime value={order.createdAt} empty="Unknown" /></td>
            <td className={`${cellClass} font-mono text-xs`}>{order.invoiceId ?? "—"}</td>
            <td className={cellClass}>{order.vpsId === null ? "—" : <ReadyOrderVps provider={provider} order={order} vpsId={order.vpsId} />}</td>
        </tr>
    );
}

/** A ready order's VPS: vendor id, IPv4 from the inventory, and the host key scanned on request, marked unverified (ORD5). */
function ReadyOrderVps({ provider, order, vpsId }: { provider: ProviderStatus; order: Order; vpsId: string }) {
    const { manager } = useVpsReadDependencies();
    const { data: [inventory] } = useReads([inventoryRead(provider)]);
    const [scan, setScan] = useState(false);
    const hostKeys = useQuery({
        queryKey: ["vps-manager", "host-keys", provider.id, vpsId],
        queryFn: ({ signal }) => manager.getVpsHostKeys(provider.id, vpsId, signal),
        enabled: scan,
        retry: false,
        staleTime: 0,
    });
    const ipv4 = inventory?.items.find((vps) => vps.id === vpsId)?.ipv4 ?? null;

    return (
        <div className="grid gap-1 text-xs">
            <span className="font-mono">{vpsId}</span>
            <span className="font-mono">{ipv4 ?? "IPv4 not listed yet"}</span>
            {!order.sshKeyApplied && <span className="text-amber-300">Fleet SSH key not applied; reinstall it from the Inventory tab.</span>}
            {!scan && <button type="button" className={actionButtonClass} onClick={() => setScan(true)}>Scan host key</button>}
            {hostKeys.isFetching && <span role="status" className="text-foreground-muted">Scanning…</span>}
            {hostKeys.error && (
                <span role="alert" className="text-red-200">
                    {hostKeys.error.message} <button type="button" className="underline" onClick={() => void hostKeys.refetch()}>Retry</button>
                </span>
            )}
            {hostKeys.data && (
                <div>
                    <span className="text-amber-300">Unverified (trust on first use)</span>
                    {hostKeys.data.keys.map((key) => (
                        <div key={key.sha256} className="font-mono break-all">{key.sha256}<div className="text-foreground-muted">{key.publicKey}</div></div>
                    ))}
                </div>
            )}
        </div>
    );
}
