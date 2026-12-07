"use client";

import { budgetStatus } from "@/app/lib/vps-manager/expenses";
import { currentUtcMonth } from "@/app/lib/vps-manager/months";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { budgetRead, currentExpensesRead } from "./read-definitions";
import { Amount, PartialTotalsNote } from "./presentation";
import { mergeReads, useProviderReads, useReads } from "./use-reads";

/** The monthly budget beside total run-rate and this month's spend, warning when either exceeds it (EXP5, informational). */
export function BudgetCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const budget = useReads([budgetRead]);
    const expenses = useProviderReads(providers, currentExpensesRead);
    const { sources, refresh } = mergeReads(budget, expenses);
    const month = currentUtcMonth();
    const limit = budget.data[0]?.monthly.amountMicrocents ?? null;
    const loaded = expenses.items.flatMap(({ data }) => (data ? [data] : []));
    const status = budgetStatus(limit, loaded, month);

    return (
        <ReadCard title="Budget" sources={sources} onRefresh={refresh}>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-foreground-muted">Monthly budget</dt><dd>{limit === null ? "Unknown" : <Amount microcents={limit} />}</dd></div>
                <div><dt className="text-foreground-muted">Total run-rate</dt><dd><Amount microcents={status.runRateMicrocents} /></dd></div>
                <div><dt className="text-foreground-muted">Spend in {month}</dt><dd><Amount microcents={status.monthSpendMicrocents} /></dd></div>
            </dl>
            {status.over && <p role="status" className="mt-3 border-l-2 border-amber-400 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">Over budget: run-rate or this month&apos;s spend exceeds the monthly budget.</p>}
            {loaded.length < providers.length && <PartialTotalsNote />}
        </ReadCard>
    );
}
