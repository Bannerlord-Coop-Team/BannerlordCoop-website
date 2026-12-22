"use client";

import { Archive, Database, Download, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { V2Backup } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { Autosaves } from "./Autosaves";
import { useDateTime, useFileSize } from "./format";
import { OperationNotice } from "./Notices";
import { buttonClass, dangerButtonClass, emptyClass, inputClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, Modal } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** The backups tab: the game's autosaves, and backups to take and restore. */
export function BackupsPanel({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const { backups } = view.state;
    return <Card headingId="backups-heading" icon={Database} title={t("backups.title")}
        description={backups?.[0] && t("backups.last", { date: when(backups[0].created_at) })}
        actions={<button type="button" disabled={!isReady(view.state)} onClick={() => view.operate("backups", "backup")} className={primaryButtonClass}><Archive aria-hidden="true" className="size-4" />{t("backups.create")}</button>}>
        <div className="space-y-5">
            <OperationNotice view={view} operations={["backup", "restore"]} />
            <ActionNotice view={view} place="backups" />
            <Autosaves view={view} blocked={blocked} />
            <section aria-labelledby="retained-heading" className="space-y-3">
                <h3 id="retained-heading" className="text-sm font-semibold">{t("backups.retained")}</h3>
                {backups === null && <p role="status" className={emptyClass}>{t("backups.loading")}</p>}
                {backups?.length === 0 && <p className={emptyClass}>{t("backups.empty")}</p>}
                {backups !== null && backups.length > 0 && <BackupList view={view} backups={backups} />}
            </section>
        </div>
    </Card>;
}

/** The backups a deleted server's owner can still download. */
export function DeletedServerBackups({ view, backups }: { view: ServerView; backups: readonly V2Backup[] }) {
    const { t } = useTranslations("server-v2");
    return <Card headingId="retained-heading" icon={Database} title={t("backups.retained")}>
        <div className="space-y-3">
            <ActionNotice view={view} place="backups" />
            <BackupList view={view} backups={backups} deleted />
        </div>
    </Card>;
}

/** Backups to download, and to restore unless the server is gone. */
function BackupList({ view, backups, deleted = false }: { view: ServerView; backups: readonly V2Backup[]; deleted?: boolean }) {
    const { t } = useTranslations("server-v2");
    return <>
        <p className="text-sm leading-6 text-foreground-muted">{t("backups.downloadHelp")}</p>
        <ul className={listClass}>{backups.map((backup) => <BackupRow key={backup.backup_id} view={view} backup={backup} deleted={deleted} />)}</ul>
    </>;
}

/** One backup with its download and restore buttons. */
function BackupRow({ view, backup, deleted }: { view: ServerView; backup: V2Backup; deleted: boolean }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const size = useFileSize();
    const [restoring, setRestoring] = useState(false);

    return <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{t(`backups.${backup.prefix}`)}<span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-200">{t("backups.available")}</span></p>
            <p className="mt-1 text-sm text-foreground-muted">{when(backup.created_at)} · {size(backup.uncompressed_size_bytes)}{backup.expires_at !== null && ` · ${t("backups.until", { date: when(backup.expires_at) })}`}</p>
            {backup.skipped_entries > 0 && <p className="mt-1 text-xs text-foreground-muted">{t("backups.skipped", { count: backup.skipped_entries })}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" onClick={() => view.download("backups", `backups/${backup.backup_id}/download`)} className={buttonClass}><Download aria-hidden="true" className="size-4" />{t("download.button")}</button>
            {!deleted && <button type="button" disabled={!isReady(view.state)} onClick={() => setRestoring(true)} className={dangerButtonClass}><RotateCcw aria-hidden="true" className="size-4" />{t("backups.restore")}</button>}
        </div>
        {restoring && <RestoreDialog view={view} backup={backup} onClose={() => setRestoring(false)} />}
    </li>;
}

/** Says what a restore replaces, and lets the viewer choose the campaign to go on with. */
function RestoreDialog({ view, backup, onClose }: { view: ServerView; backup: V2Backup; onClose: () => void }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const [saveName, setSaveName] = useState(backup.saves.at(0));

    /** Starts the restore; without a campaign it goes on with the one played when the backup was taken. */
    function restore() {
        onClose();
        void view.operate("backups", "restore", { backup_id: backup.backup_id, save_name: saveName });
    }

    return <Modal danger title={t("backups.restoreConfirm", { date: when(backup.created_at) })} onClose={onClose}>
        <div className="mt-5 space-y-4 text-sm leading-6">
            <p className="text-foreground-muted">{t("backups.restoreWarning")}</p>
            {saveName === undefined ? <p>{t("backups.restorePlayed")}</p>
                : <label className="block">{t("backups.restoreSave")}<select value={saveName} onChange={(event) => setSaveName(event.target.value)} className={`${inputClass} mt-2`}>{backup.saves.map((name) => <option key={name}>{name}</option>)}</select></label>}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={!isReady(view.state)} onClick={restore} className={dangerButtonClass}>{t("backups.restoreNow")}</button>
        </div>
    </Modal>;
}
