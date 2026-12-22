"use client";

import { CircleAlert, Copy, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass, primaryButtonClass, saveButtonClass } from "./styles";
import { useFileSize } from "./format";
import type { NoticePlace, ServerView } from "./use-server";
import type { UploadProgress } from "./use-upload";

type CardProps = Omit<ComponentPropsWithoutRef<"section">, "title"> & {
    headingId: string; title: ReactNode; icon?: LucideIcon; description?: ReactNode; actions?: ReactNode; danger?: boolean;
    /** Lets lists and editors run edge to edge instead of inside the padded body. */
    flush?: boolean;
};

/** The card every tab uses: a titled header with its actions above the body. */
export function Card({ headingId, title, icon: Icon, description, actions, danger = false, flush = false, children, ...section }: CardProps) {
    return <section aria-labelledby={headingId} className={`min-w-0 rounded-lg border bg-surface ${danger ? "border-red-400/25" : "border-white/10"}`} {...section}>
        <div className={`relative flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 ${danger ? "border-red-400/20" : "border-white/10"}`}>
            <div className="min-w-0">
                <h2 id={headingId} className={`flex items-center gap-2 text-base font-semibold ${danger ? "text-red-200" : "text-foreground"}`}>
                    {Icon && <Icon aria-hidden="true" className={`size-4 shrink-0 ${danger ? "text-red-300" : "text-gold"}`} />}{title}</h2>
                {description && <div className="mt-1 text-sm leading-6 text-foreground-muted">{description}</div>}
            </div>
            {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
        </div>
        {flush ? children : <div className="p-5">{children}</div>}
    </section>;
}

/** Disables controls that Control Plane V2 cannot serve yet and says so: above them, or on hover and focus with `compact`.
 * Every such control on the page sits inside this component. */
export function NotAvailableYet({ children, compact = false, className = "" }: { children?: ReactNode; compact?: boolean; className?: string }) {
    const { t } = useTranslations("server-v2");
    const id = useId();
    if (!compact) return <div className={className}>
        <p id={id} className={`text-xs leading-5 text-foreground-muted ${children ? "mb-2" : ""}`}>{t("notAvailable")}</p>
        {children && <fieldset disabled aria-describedby={id} className="min-w-0">{children}</fieldset>}
    </div>;
    return <div tabIndex={0} aria-describedby={id} className={`group relative inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-gold ${className}`}>
        <fieldset disabled className="contents">{children}</fieldset>
        <span id={id} role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-max max-w-40 -translate-x-1/2 rounded border border-white/15 bg-background px-3 py-2 text-xs leading-5 text-foreground shadow-xl group-hover:block group-focus:block">{t("notAvailable")}</span>
    </div>;
}

/** How long a button shows that it copied. */
const FEEDBACK_MILLISECONDS = 2_000;

/** Copies a text to the clipboard and says whether that worked. */
export function CopyButton({ text, label }: { /** Null while there is nothing to copy. */ text: string | null; label: string }) {
    const { t } = useTranslations("server-v2");
    const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
    useEffect(() => {
        if (copied === null) return;
        const timer = setTimeout(() => setCopied(null), FEEDBACK_MILLISECONDS);
        return () => clearTimeout(timer);
    }, [copied]);
    return <button type="button" disabled={text === null} aria-live="polite" title={label} onClick={() => navigator.clipboard.writeText(text!).then(() => setCopied("copied"), () => setCopied("failed"))} className={buttonClass}>
        <Copy className="size-4" aria-hidden="true" />{copied === null ? label : t(`address.${copied}`)}</button>;
}

/** The result of the last action taken in one place, until the next action or until its cause is gone. */
export function ActionNotice({ view, place, className = "" }: { view: ServerView; place: NoticePlace; className?: string }) {
    const notice = view.state.notices[place];
    if (!notice) return null;
    return <p role={notice.error ? "alert" : "status"} className={`max-w-xl text-sm leading-6 ${notice.error ? "text-red-300" : "text-foreground-muted"} ${className}`}>{notice.text}</p>;
}

/** How much of an upload has arrived. */
export function UploadBar({ label, progress }: { label: string; progress: UploadProgress }) {
    const size = useFileSize();
    return <div className="mb-3 text-sm leading-6 text-foreground-muted">
        <p className="flex flex-wrap justify-between gap-x-3"><span role="status">{label}</span><span className="tabular-nums">{size(progress.arrived)} / {size(progress.total)}</span></p>
        <progress className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-white/10 [&::-moz-progress-bar]:bg-gold [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:bg-gold" value={progress.arrived} max={progress.total || 1} aria-label={label} />
    </div>;
}

/** Shows whether a form has unsaved changes and pins itself to the bottom of the screen while it has. */
export function SaveBar({ dirty, saving, disabled = false, buttonsAlways = false, hint, saveLabel, onDiscard, onSave, children }: {
    dirty: boolean; saving: boolean; disabled?: boolean; /** Shows the buttons, disabled, even without changes. */ buttonsAlways?: boolean; hint?: string; saveLabel: string; onDiscard: () => void; onSave: () => void; children?: ReactNode;
}) {
    const { t } = useTranslations("server-v2");
    return <>
        {dirty && <div aria-hidden="true" className="h-28 sm:h-20" />}
        <div className={dirty ? "fixed inset-x-0 bottom-0 z-30 border-t border-gold/60 bg-surface shadow-[0_-12px_32px_rgba(0,0,0,0.45)]" : "rounded-b-lg border-t border-white/10 bg-surface"}>
            <div className={`flex flex-wrap items-center justify-between gap-3 ${dirty ? "site-container py-4" : "px-5 py-3"}`}>
                <div className="min-w-0 text-sm">
                    {dirty ? <p role="status" className="flex items-center gap-2 font-semibold text-gold"><CircleAlert className="size-5 shrink-0" aria-hidden="true" />{t("saveBar.unsaved")}</p> : <p className="text-foreground-muted">{t("saveBar.clean")}</p>}
                    {dirty && hint && <p className="mt-1 text-foreground">{hint}</p>}
                    {children}
                </div>
                {(dirty || buttonsAlways) && <div className="ml-auto flex gap-2">
                    <button type="button" disabled={!dirty || saving} onClick={onDiscard} className={buttonClass}>{t("saveBar.discard")}</button>
                    <button type="button" disabled={!dirty || saving || disabled} onClick={onSave} className={dirty ? saveButtonClass : primaryButtonClass}>{saving ? t("saveBar.saving") : saveLabel}</button>
                </div>}
            </div>
        </div>
    </>;
}

/** A modal dialog; the browser keeps focus inside it and Escape closes it. */
export function Modal({ title, danger = false, onClose, children }: { title: string; danger?: boolean; onClose: () => void; children: ReactNode }) {
    const { t } = useTranslations("server-v2");
    const dialog = useRef<HTMLDialogElement>(null);
    const id = useId();
    useEffect(() => {
        const element = dialog.current!;
        element.showModal();
        return () => element.close();
    }, []);
    return <dialog ref={dialog} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }}
        className={`fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-lg border bg-surface-raised p-0 text-foreground shadow-2xl backdrop:bg-black/80 ${danger ? "border-red-400/35" : "border-gold/30"}`}>
        <div className={`border-t-2 p-5 sm:p-7 ${danger ? "border-red-400" : "border-gold"}`}>
            <div className="flex items-start justify-between gap-3"><h2 id={id} className="font-display text-2xl font-semibold">{title}</h2>
                <button type="button" aria-label={t("dialog.cancel")} onClick={onClose} className={`${buttonClass} shrink-0 px-2`}><X aria-hidden="true" className="size-5" /></button></div>
            {children}
        </div>
    </dialog>;
}
