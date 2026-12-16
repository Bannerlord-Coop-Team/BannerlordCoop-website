"use client";

import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { balanceRead } from "./read-definitions";
import { Amount, CardTable, cellClass } from "./presentation";
import { useProviderReads } from "./use-reads";

const COLUMNS = ["Provider", "Credit"];

/** Account credit for each given provider; the dashboard passes only providers declaring `account_balance` (BIL4, PRV2). */
export function BalanceCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const balances = useProviderReads(providers, balanceRead);

    return (
        <ReadCard title="Account credit" sources={balances.sources} onRefresh={balances.refresh}>
            <CardTable columns={COLUMNS}>
                {balances.items.map(({ provider, data }) => data && (
                    <tr key={provider.id}>
                        <td className={cellClass}>{provider.displayName}</td>
                        <td className={cellClass}><Amount microcents={data.credit.amountMicrocents} /></td>
                    </tr>
                ))}
            </CardTable>
        </ReadCard>
    );
}
