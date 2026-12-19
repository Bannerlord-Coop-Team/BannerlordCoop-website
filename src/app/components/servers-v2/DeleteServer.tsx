"use client";

import { Trash2, TriangleAlert } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass, dangerButtonClass, inputClass } from "./styles";
import { ActionNotice, Card, Modal } from "./ui";
import type { ServerView } from "./use-server";

/** Deletes the server after its name was typed and the loss accepted. */
export function DeleteServer({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const id = useId();
    const { server, status } = view.state;
    const [open, setOpen] = useState(false);
    const [typed, setTyped] = useState("");
    const [accepted, setAccepted] = useState(false);
    const close = () => { setOpen(false); setTyped(""); setAccepted(false); };

    /** Starts the deletion once both confirmations are given. */
    function submit(event: FormEvent) {
        event.preventDefault();
        if (typed !== server.name || !accepted) return;
        close();
        void view.operate("delete", "delete");
    }

    return <Card headingId="delete-heading" icon={TriangleAlert} danger title={t("delete.title")}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-6 text-foreground-muted">{t("delete.description")}</p>
            <button type="button" disabled={status === null || status.kind === "BUSY"} onClick={() => setOpen(true)} className={`${dangerButtonClass} min-h-11 shrink-0`}><Trash2 aria-hidden="true" className="size-4" />{t("delete.open")}</button>
        </div>
        <ActionNotice view={view} place="delete" className="mt-3" />
        {open && <Modal danger title={t("delete.dialogTitle")} onClose={close}>
            <p className="mt-3 text-lg font-medium break-words text-red-200">{server.name}</p>
            <p className="mt-3 text-sm leading-6 text-foreground-muted">{t("delete.warning")}</p>
            <form onSubmit={submit} className="mt-5">
                <label htmlFor={id} className="text-sm font-medium">{t("delete.typeName")}</label>
                <input id={id} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} aria-describedby={`${id}-hint`} className={`${inputClass} mt-2 min-h-12 text-base`} />
                <p id={`${id}-hint`} className="mt-2 text-xs text-foreground-muted">{t("delete.exactName")}</p>
                <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm leading-6"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-1 size-4 shrink-0 accent-red-400" />{t("delete.accept")}</label>
                <div className="mt-6 flex flex-col-reverse gap-3 border-t border-white/10 pt-5 sm:flex-row sm:justify-end">
                    <button type="button" onClick={close} className={buttonClass}>{t("dialog.cancel")}</button>
                    <button type="submit" disabled={typed !== server.name || !accepted} className={dangerButtonClass}>{t("delete.confirm")}</button>
                </div>
            </form>
        </Modal>}
    </Card>;
}
