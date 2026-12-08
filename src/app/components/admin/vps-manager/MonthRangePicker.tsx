"use client";

import { useState, type FormEvent } from "react";
import { monthRangeError, type MonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";

const inputClass = "border border-white/15 bg-background px-2 py-1 text-sm text-foreground";

/** Picks the inclusive month range for spend and invoices, refusing a reversed or over-24-month range before any read (EXP2, BIL1). */
export function MonthRangePicker({ range, onChange }: { range: MonthRange; onChange: (range: MonthRange) => void }) {
    const [draft, setDraft] = useState(range);
    const error = monthRangeError(draft);
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (error === null) onChange(draft);
    };

    return (
        <form onSubmit={submit} aria-label="Spend and invoice months" className="flex flex-wrap items-end gap-3 text-xs text-foreground-muted">
            <label className="flex flex-col gap-1">From<input type="month" className={inputClass} value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
            <label className="flex flex-col gap-1">To<input type="month" className={inputClass} value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
            <button type="submit" disabled={error !== null} className="min-h-9 border border-white/15 px-3 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] disabled:opacity-40">Apply</button>
            {error && <span className="text-amber-300">{error}</span>}
        </form>
    );
}
