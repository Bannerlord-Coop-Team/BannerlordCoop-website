"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass, primaryButtonClass, saveButtonClass } from "./styles";
import type { NoticePlace, ServerView } from "./use-server";

type CardProps = {
    headingId: string; title: ReactNode; description?: ReactNode; actions?: ReactNode; danger?: boolean;
    /** Frames an editor whose rows run edge to edge. */
    flush?: boolean; children: ReactNode;
};

/** One section of a tab: its title and actions in a narrow left column, its content in the wide one. */
export function Card({ headingId, title, description, actions, danger = false, flush = false, children }: CardProps) {
    return <section aria-labelledby={headingId} className={`grid min-w-0 gap-x-12 gap-y-5 border-t pt-5 first:border-t-0 first:pt-2 lg:grid-cols-[15rem_minmax(0,1fr)] ${danger ? "border-red-400/40" : "border-white/20"}`}>
        <div className="min-w-0">
            <h2 id={headingId} className={`font-display text-2xl leading-tight font-semibold ${danger ? "text-red-200" : "text-foreground"}`}>{title}</h2>
            {description && <div className="mt-2 text-sm leading-6 text-foreground-muted">{description}</div>}
            {actions && <div className="mt-4 flex flex-wrap items-start gap-2 lg:flex-col">{actions}</div>}
        </div>
        <div className={`min-w-0 ${flush ? "border border-white/10 bg-surface" : ""}`}>{children}</div>
    </section>;
}

/** The console's frame: its title and, joined to the top edge, the actions. */
export function ConsoleFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
    const { t } = useTranslations("server-v2");
    return <section aria-labelledby="console-heading" className="min-w-0 border border-white/15 bg-surface">
        <div className="relative flex flex-wrap items-stretch justify-between border-b border-white/15">
            <h2 id="console-heading" className="flex min-h-12 items-center px-4 font-display text-xl font-semibold">{t("console.title")}</h2>
            {actions && <div className="flex w-full divide-x divide-white/15 border-t border-white/15 sm:w-auto sm:border-t-0 sm:border-l">{actions}</div>}
        </div>
        {children}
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
    return <div tabIndex={0} aria-describedby={id} className={`group relative inline-flex focus-visible:outline-2 focus-visible:outline-gold ${className}`}>
        <fieldset disabled className="contents">{children}</fieldset>
        <span id={id} role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-max max-w-40 -translate-x-1/2 border border-white/15 bg-background px-3 py-2 text-xs leading-5 text-foreground shadow-xl group-hover:block group-focus:block">{t("notAvailable")}</span>
    </div>;
}

/** The result of the last action taken in one place, until the next action or until its cause is gone. */
export function ActionNotice({ view, place, className = "" }: { view: ServerView; place: NoticePlace; className?: string }) {
    const notice = view.state.notices[place];
    if (!notice) return null;
    return <p role={notice.error ? "alert" : "status"} className={`max-w-xl text-sm leading-6 ${notice.error ? "text-red-300" : "text-foreground-muted"} ${className}`}>{notice.text}</p>;
}

/** Shows whether a form has unsaved changes and pins itself to the bottom of the screen while it has. */
export function SaveBar({ dirty, saving, disabled = false, buttonsAlways = false, hint, saveLabel, onDiscard, onSave, children }: {
    dirty: boolean; saving: boolean; disabled?: boolean; /** Shows the buttons, disabled, even without changes. */ buttonsAlways?: boolean; hint?: string; saveLabel: string; onDiscard: () => void; onSave: () => void; children?: ReactNode;
}) {
    const { t } = useTranslations("server-v2");
    return <>
        {dirty && <div aria-hidden="true" className="h-28 sm:h-20" />}
        <div className={dirty ? "fixed inset-x-0 bottom-0 z-30 border-t border-gold/60 bg-surface shadow-[0_-12px_32px_rgba(0,0,0,0.45)]" : "border-t border-white/10 bg-surface"}>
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
        className={`fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto border bg-surface-raised p-0 text-foreground shadow-2xl backdrop:bg-black/80 ${danger ? "border-red-400/35" : "border-gold/30"}`}>
        <div className="p-5 sm:p-7">
            <div className="flex items-start justify-between gap-3"><h2 id={id} className="font-display text-2xl font-semibold">{title}</h2>
                <button type="button" aria-label={t("dialog.cancel")} onClick={onClose} className={`${buttonClass} shrink-0 px-2`}><X aria-hidden="true" className="size-5" /></button></div>
            {children}
        </div>
    </dialog>;
}
