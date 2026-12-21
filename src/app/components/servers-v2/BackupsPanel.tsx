"use client";

import { Archive, Database, RotateCcw } from "lucide-react";
import type { V2Backup } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { useDateTime, useFileSize } from "./format";
import { OperationNotice } from "./Notices";
import { dangerButtonClass, emptyClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, NotAvailableYet } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** The backups tab: takes a backup, lists them and restores one. */
export function BackupsPanel({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const { backups } = view.state;
    const ready = isReady(view.state);
    return <Card headingId="backups-heading" icon={Database} title={t("backups.title")}
        description={backups?.[0] && t("backups.last", { date: when(backups[0].created_at) })}
        actions={<button type="button" disabled={!ready} onClick={() => view.operate("backups", "backup")} className={primaryButtonClass}><Archive aria-hidden="true" className="size-4" />{t("backups.create")}</button>}>
        <div className="space-y-5">
            <OperationNotice view={view} operations={["backup", "restore"]} />
            <ActionNotice view={view} place="backups" />
            <section aria-labelledby="autosaves-heading" className="space-y-3">
                <h3 id="autosaves-heading" className="text-sm font-semibold">{t("backups.autosaves")}</h3>
                <NotAvailableYet className={emptyClass} />
            </section>
            <section aria-labelledby="retained-heading" className="space-y-3">
                <h3 id="retained-heading" className="text-sm font-semibold">{t("backups.retained")}</h3>
                {backups === null && <p role="status" className={emptyClass}>{t("backups.loading")}</p>}
                {backups?.length === 0 && <p className={emptyClass}>{t("backups.empty")}</p>}
                {backups !== null && backups.length > 0 && <ul className={listClass}>{backups.map((backup) => <BackupRow key={backup.backup_id} view={view} backup={backup} ready={ready} />)}</ul>}
            </section>
        </div>
    </Card>;
}

/** One backup with its restore button. */
function BackupRow({ view, backup, ready }: { view: ServerView; backup: V2Backup; ready: boolean }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const size = useFileSize();
    const created = when(backup.created_at);

    /** Confirms what a restore replaces before starting it. */
    function restore() {
        if (window.confirm(`${t("backups.restoreConfirm", { date: created })}\n\n${t("backups.restoreWarning")}`)) void view.operate("backups", "restore", { backup_id: backup.backup_id });
    }

    return <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{t(`backups.${backup.prefix}`)}<span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-200">{t("backups.available")}</span></p>
            <p className="mt-1 text-sm text-foreground-muted">{created} · {size(backup.uncompressed_size_bytes)}{backup.expires_at !== null && ` · ${t("backups.until", { date: when(backup.expires_at) })}`}</p>
            {backup.skipped_entries > 0 && <p className="mt-1 text-xs text-foreground-muted">{t("backups.skipped", { count: backup.skipped_entries })}</p>}
        </div>
        <button type="button" disabled={!ready} onClick={restore} className={`${dangerButtonClass} shrink-0`}><RotateCcw aria-hidden="true" className="size-4" />{t("backups.restore")}</button>
    </li>;
}
