"use client";

import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { balanceRead } from "./read-definitions";
import { Amount, cellClass, TableHead, tableClass } from "./presentation";
import { useProviderReads } from "./use-reads";

const COLUMNS = ["Provider", "Credit", "As of"];

/** Account credit for each given provider; the dashboard passes only providers declaring `account_balance` (BIL4, PRV2). */
export function BalanceCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const balances = useProviderReads(providers, balanceRead);

    return (
        <ReadCard title="Account credit" sources={balances.sources} onRefresh={balances.refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {balances.items.map(({ provider, data }) => data && (
                            <tr key={provider.id}>
                                <td className={cellClass}>{provider.displayName}</td>
                                <td className={cellClass}><Amount microcents={data.credit.amountMicrocents} /></td>
                                <td className={cellClass}><LocalDateTime value={data.asOf} /></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </ReadCard>
    );
}
