"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { findOrphans, type Orphans, type UncheckedReason } from "@/app/lib/vps-manager/inventory-join";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { controlPlaneHostsRead, inventoryRead } from "./read-definitions";
import { cellClass, TableHead, tableClass } from "./presentation";
import { mergeReads, useProviderReads, useReads } from "./use-reads";

// Why a provider's CP hosts were not checked, worded for the admin (INV3, PRV3).
const UNCHECKED_TEXT: Record<UncheckedReason, string> = {
    loading: "inventory still loading",
    failed: "inventory read failed",
    incomplete: "the vendor list is incomplete",
    disabled: "provider disabled in the VPS Manager",
    not_in_manager: "provider not configured in the VPS Manager",
};

/** One orphan table row: a stable key and its cells in column order. */
type OrphanRow = { key: string; cells: string[] };

/** VPSs the vendor lists that the CP has not registered, and CP hosts the vendor does not list, over the INV2 join (INV3).
 * `providers` is the whole provider list, so CP hosts of disabled or unknown providers are reported as unchecked. */
export function OrphansCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const inventory = useProviderReads(providers.filter((provider) => provider.enabled), inventoryRead);
    const hosts = useReads([controlPlaneHostsRead]);
    const { sources, refresh } = mergeReads(inventory, hosts);
    const [hostList] = hosts.data;
    const orphans = hostList && findOrphans(providers, inventory.items, hostList);
    const name = (providerId: string) => providers.find((provider) => provider.id === providerId)?.displayName ?? providerId;

    return (
        <ReadCard title="Orphans" sources={sources} onRefresh={refresh}>
            <OrphansBody orphans={orphans} hostsFailed={hosts.sources[0].error !== null} name={name} />
        </ReadCard>
    );
}

/** The orphan tables once the CP host list has loaded, else a wait notice while it loads. */
function OrphansBody({ orphans, hostsFailed, name }: { orphans: Orphans | undefined; hostsFailed: boolean; name: (providerId: string) => string }) {
    if (orphans !== undefined) return <OrphanTables orphans={orphans} name={name} />;
    // The card already shows the host list's failure with its retry.
    if (hostsFailed) return null;
    return <p role="status" className="text-sm text-foreground-muted">Waiting for the control plane host list…</p>;
}

/** The unchecked providers, then both orphan lists. */
function OrphanTables({ orphans, name }: { orphans: Orphans; name: (providerId: string) => string }) {
    const unregisteredRows: OrphanRow[] = orphans.unregistered.map((vps) => ({
        key: `${vps.providerId}:${vps.id}`,
        cells: [name(vps.providerId), `${vps.name} (${vps.id})`, vps.status],
    }));
    const missingRows: OrphanRow[] = orphans.missing.map((host) => ({
        key: `${host.providerId}:${host.vendorId}`,
        cells: [name(host.providerId), host.vendorId, String(host.occupiedSlots)],
    }));
    return (
        <div className="grid gap-5">
            {orphans.unchecked.length > 0 && (
                <ul aria-label="Providers not checked" className="grid gap-1 text-sm text-amber-300">
                    {orphans.unchecked.map((entry) => (
                        <li key={entry.providerId}>{name(entry.providerId)}: {UNCHECKED_TEXT[entry.reason]}; {entry.hostCount} control plane host(s) not checked for missing VPSs.</li>
                    ))}
                </ul>
            )}
            <OrphanTable title="Not registered in the control plane" columns={["Provider", "VPS", "Status"]} rows={unregisteredRows} empty="Every listed VPS is registered." />
            <OrphanTable title="Missing from the vendor" columns={["Provider", "Vendor id", "Occupied slots"]} rows={missingRows} empty="Every checked control plane host is listed by its vendor." />
        </div>
    );
}

/** One titled orphan list, or its empty text. */
function OrphanTable({ title, columns, rows, empty }: { title: string; columns: string[]; rows: OrphanRow[]; empty: string }) {
    return (
        <section aria-label={title}>
            <h3 className="font-label text-xs font-semibold uppercase tracking-[0.12em] text-foreground-muted">{title}</h3>
            {rows.length === 0 ? <Empty>{empty}</Empty> : (
                <div className="overflow-x-auto">
                    <table className={tableClass}>
                        <TableHead columns={columns} />
                        <tbody className="divide-y divide-white/10">
                            {rows.map((row) => <tr key={row.key}>{row.cells.map((cell, index) => <td key={index} className={cellClass}>{cell}</td>)}</tr>)}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
