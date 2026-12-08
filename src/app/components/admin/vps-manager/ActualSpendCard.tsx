"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { actualSpendCsv } from "@/app/lib/vps-manager/csv";
import { spendByMonth, type MonthSpend } from "@/app/lib/vps-manager/expenses";
import type { MonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { CsvExportButton } from "./CsvExportButton";
import { ReadCard } from "./ReadCard";
import { expensesRead } from "./read-definitions";
import { Amount, cellClass, regionLabel, TableHead, tableClass } from "./presentation";
import { useProviderReads } from "./use-reads";

const COLUMNS = ["Month", "Provider", "Region", "Amount"];

/** Actual spend by month, provider and region for the picked month range, exportable as CSV (EXP2, EXP6). */
export function ActualSpendCard({ providers, range }: { providers: readonly ProviderStatus[]; range: MonthRange }) {
    const expenses = useProviderReads(providers, (provider) => expensesRead(provider, range));
    const months = spendByMonth(expenses.items.flatMap(({ provider, data }) => (data ? [{ providerName: provider.displayName, summary: data }] : [])));

    return (
        <ReadCard title={`Actual spend, ${range.from} to ${range.to}`} sources={expenses.sources} onRefresh={expenses.refresh}>
            <CsvExportButton filename={`vps-spend-${range.from}-to-${range.to}.csv`} csv={() => actualSpendCsv(months)} sources={expenses.sources} />
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {months.map((month) => <MonthSpendRows key={month.month} spend={month} />)}
                    </tbody>
                </table>
                {months.length === 0 && <Empty>No spend in this range.</Empty>}
            </div>
        </ReadCard>
    );
}

/** One month's spend rows followed by its total. */
function MonthSpendRows({ spend }: { spend: MonthSpend }) {
    return (
        <>
            {spend.rows.map((row) => (
                <tr key={`${row.providerName}:${row.regionId ?? ""}:${row.manual}`}>
                    <td className={cellClass}>{spend.month}</td>
                    <td className={cellClass}>{row.providerName}</td>
                    <td className={cellClass}>{regionLabel(row.regionId)}</td>
                    <td className={cellClass}><Amount microcents={row.amountMicrocents} manual={row.manual} /></td>
                </tr>
            ))}
            <tr className="font-semibold">
                <td className={cellClass} colSpan={3}>{spend.month} total</td>
                <td className={cellClass}><Amount microcents={spend.totalMicrocents} /></td>
            </tr>
        </>
    );
}
