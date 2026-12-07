"use client";

import { useState, type FormEvent } from "react";
import { sumMicrocents } from "@/app/lib/vps-manager/money";
import { monthRangeError, type MonthRange } from "@/app/lib/vps-manager/months";
import type { ExpenseSummary, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { expensesRead } from "./read-definitions";
import { Amount, cellClass, regionLabel, tableClass, tableHeadClass } from "./presentation";
import { useReads, useVpsReadDependencies } from "./use-reads";

type SpendRow = { month: string; providerName: string; regionId: string | null; amountMicrocents: number; manual: boolean };

/** Actual spend by month, provider and region for a picked month range (EXP2); the range also drives the invoice cards. */
export function ActualSpendCard({ providers, range, onRangeChange }: {
    providers: readonly ProviderStatus[];
    range: MonthRange;
    onRangeChange: (range: MonthRange) => void;
}) {
    const dependencies = useVpsReadDependencies();
    const expenses = useReads(providers.map((provider) => expensesRead(dependencies, provider, range)));
    const rows = spendRows(providers, expenses.data);
    const months = [...new Set(rows.map((row) => row.month))].sort().reverse();

    return (
        <ReadCard title="Actual spend" sources={expenses.sources} onRefresh={expenses.refresh} controls={<MonthRangePicker range={range} onChange={onRangeChange} />}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <thead className={tableHeadClass}>
                        <tr><th className={cellClass}>Month</th><th className={cellClass}>Provider</th><th className={cellClass}>Region</th><th className={cellClass}>Amount</th></tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                        {months.flatMap((month) => {
                            const monthRows = rows.filter((row) => row.month === month);
                            return [
                                ...monthRows.map((row) => (
                                    <tr key={`${month}:${row.providerName}:${row.regionId ?? ""}:${row.manual}`}>
                                        <td className={cellClass}>{month}</td><td className={cellClass}>{row.providerName}</td><td className={cellClass}>{regionLabel(row.regionId)}</td>
                                        <td className={cellClass}><Amount microcents={row.amountMicrocents} manual={row.manual} /></td>
                                    </tr>
                                )),
                                <tr key={`${month}:total`} className="font-semibold"><td className={cellClass} colSpan={3}>{month} total</td><td className={cellClass}><Amount microcents={sumMicrocents(monthRows.map((row) => row.amountMicrocents))} /></td></tr>,
                            ];
                        })}
                    </tbody>
                </table>
                {rows.length === 0 && <p className="py-6 text-center text-sm text-foreground-muted">No spend in this range.</p>}
            </div>
        </ReadCard>
    );
}

/** Flattens each loaded provider's actual rows into labelled table rows. */
function spendRows(providers: readonly ProviderStatus[], summaries: readonly (ExpenseSummary | undefined)[]): SpendRow[] {
    return providers.flatMap((provider, index) => (summaries[index]?.actual ?? []).map((row) => ({
        month: row.month,
        providerName: provider.displayName,
        regionId: row.regionId,
        amountMicrocents: row.amount.amountMicrocents,
        manual: row.source === "manual",
    })));
}

/** Picks an inclusive month range, refusing a reversed or over-24-month range before any read (EXP2). */
function MonthRangePicker({ range, onChange }: { range: MonthRange; onChange: (range: MonthRange) => void }) {
    const [draft, setDraft] = useState(range);
    const error = monthRangeError(draft);
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (error === null) onChange(draft);
    };
    const inputClass = "border border-white/15 bg-background px-2 py-1 text-sm text-foreground";

    return (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3 text-xs text-foreground-muted">
            <label className="flex flex-col gap-1">From<input type="month" className={inputClass} value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
            <label className="flex flex-col gap-1">To<input type="month" className={inputClass} value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
            <button type="submit" disabled={error !== null} className="min-h-9 border border-white/15 px-3 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] disabled:opacity-40">Apply</button>
            {error && <span className="text-amber-300">{error}</span>}
        </form>
    );
}
