"use client";

import { LoaderCircle } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { actionButtonClass, fieldClass } from "./presentation";
import type { LastWrite } from "./use-manager-write";

// The confirm step every VPS write shares: optional typed confirmation (TRM3, BIL3), an optional reason (API8), and its outcome (UI6).

const REASON_MAX_LENGTH = 1000; // The longest reason the manager accepts (API8).
// What an unclear outcome means (UI6).
const UNCLEAR_TEXT = { unknown: "The vendor may have applied it", uncertain: "The VPS Manager gave no clear answer" } as const;

/** A confirm form: the action's own fields, a typed confirmation when `confirm` is set, a reason, submit or back, and `pendingText` while in flight (UI6). */
export function WriteForm({ label, children, confirm, submitLabel, pending, pendingText, blocked, onSubmit, onCancel }: {
    label: string;
    children?: ReactNode;
    // What the admin must type, how to say it, and whether the typed text matches.
    confirm?: { prompt: string; matches: (typed: string) => boolean };
    submitLabel: string;
    pending: boolean;
    pendingText: string;
    blocked?: string | null;
    onSubmit: (reason: string) => void;
    onCancel: () => void;
}) {
    const id = useId();
    const [typed, setTyped] = useState("");
    const [reason, setReason] = useState("");
    const confirmed = confirm === undefined || confirm.matches(typed);
    const disabled = pending || !confirmed || Boolean(blocked);

    /** Submits once confirmed; the button is disabled otherwise, so this guards only a keyboard submit. */
    function submit(event: FormEvent) {
        event.preventDefault();
        if (disabled) return;
        onSubmit(reason);
    }

    return (
        <form aria-label={label} onSubmit={submit} className="grid gap-3 border-l-2 border-gold/40 bg-gold/5 px-4 py-3 text-xs">
            {children}
            {confirm && (
                <label htmlFor={`${id}-confirm`} className="text-foreground-muted">{confirm.prompt}
                    <input id={`${id}-confirm`} className={fieldClass} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
                </label>
            )}
            <label htmlFor={`${id}-reason`} className="text-foreground-muted">Reason (optional)
                <textarea id={`${id}-reason`} className={fieldClass} rows={2} maxLength={REASON_MAX_LENGTH} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            {blocked && <p className="text-amber-300">{blocked}</p>}
            <div className="flex flex-wrap gap-2">
                <button type="submit" className={actionButtonClass} disabled={disabled}>
                    {pending && <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />} {submitLabel}
                </button>
                <button type="button" className={actionButtonClass} onClick={onCancel} disabled={pending}>Back</button>
            </div>
            {pending && <p role="status" className="text-foreground-muted">{pendingText}</p>}
        </form>
    );
}

/** Says how a write ended: its result, or for an unknown or uncertain outcome what to check in the vendor state,
 * which was just re-read, or needs Refresh when that re-read failed (UI6). */
export function OutcomeNotice<I, R>({ last, applied, check }: {
    last: LastWrite<I, R> | null;
    applied: (result: R) => ReactNode;
    // What to check in the re-read vendor state before trying again, as a sentence.
    check: (intent: I) => string;
}) {
    if (last === null) return null;
    const { outcome } = last;
    if (outcome.kind === "applied") return <p role="status" className="text-xs text-emerald-300">{applied(outcome.result)}</p>;
    if (outcome.kind === "refused") return <p role="alert" className="text-xs text-red-200">{outcome.error.message}</p>;
    return <p role="alert" className="text-xs text-amber-300">{UNCLEAR_TEXT[outcome.kind]} ({outcome.error.message}). {rereadText(last.reread)} {check(last.intent)}</p>;
}

/** What the shown vendor state is, by whether its re-read after the action succeeded (UI6). */
function rereadText(reread: boolean): string {
    if (reread) return "The vendor state shown was re-read just now.";
    return "Re-reading the vendor state failed; use Refresh before checking it.";
}
