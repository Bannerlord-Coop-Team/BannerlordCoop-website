"use client";

import { sumMicrocents } from "@/app/lib/vps-manager/money";
import type { MonthRange } from "@/app/lib/vps-manager/months";
import type { ExpenseSummary, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { budgetRead, expensesRead } from "./read-definitions";
import { Amount } from "./presentation";
import { useReads, useVpsReadDependencies } from "./use-reads";

/** The monthly budget beside total run-rate and this month's spend, warning when either exceeds it (EXP5, informational). */
export function BudgetCard({ providers, range }: { providers: readonly ProviderStatus[]; range: MonthRange }) {
    const dependencies = useVpsReadDependencies();
    const budget = useReads([budgetRead(dependencies)]);
    const expenses = useReads(providers.map((provider) => expensesRead(dependencies, provider, range)));
    const refresh = () => {
        budget.refresh();
        expenses.refresh();
    };
    const [read] = budget.data;
    const loaded = expenses.data.filter((summary) => summary !== undefined);
    const runRate = sumMicrocents(loaded.flatMap((summary) => summary.runRate.map((row) => row.monthly.amountMicrocents)));
    const monthSpend = currentMonthSpend(loaded, range.to);
    const limit = read?.monthly.amountMicrocents;
    const over = limit !== undefined && (runRate > limit || monthSpend > limit);

    return (
        <ReadCard title="Budget" sources={[...budget.sources, ...expenses.sources]} onRefresh={refresh}>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-foreground-muted">Monthly budget</dt><dd>{limit === undefined ? "Unknown" : <Amount microcents={limit} />}</dd></div>
                <div><dt className="text-foreground-muted">Total run-rate</dt><dd><Amount microcents={runRate} /></dd></div>
                <div><dt className="text-foreground-muted">Spend in {range.to}</dt><dd><Amount microcents={monthSpend} /></dd></div>
            </dl>
            {over && <p role="status" className="mt-3 border-l-2 border-amber-400 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">Over budget: run-rate or this month&apos;s spend exceeds the monthly budget.</p>}
            {loaded.length < providers.length && <p className="mt-3 text-xs text-foreground-muted">Totals exclude providers whose expenses have not loaded.</p>}
        </ReadCard>
    );
}

/** Sums every provider's actual spend rows for one month across regions. */
function currentMonthSpend(summaries: readonly ExpenseSummary[], month: string): number {
    return sumMicrocents(summaries.flatMap((summary) => summary.actual.filter((row) => row.month === month).map((row) => row.amount.amountMicrocents)));
}
