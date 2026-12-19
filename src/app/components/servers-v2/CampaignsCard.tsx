"use client";

import { Download, RefreshCw, Save, Sparkles, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { V2_MAX_FILE_BYTES, type V2File } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { useFileSize } from "./format";
import { buttonClass, emptyClass, iconButtonClass, inputClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, Modal, NotAvailableYet } from "./ui";
import { isReady, type ServerView } from "./use-server";

type World = { name: string; files: V2File[] };

/** Groups the save files the API lists into worlds: files that differ only in their extension. */
export function groupWorlds(files: readonly V2File[]): World[] {
    const worlds = new Map<string, V2File[]>();
    for (const file of files) {
        const name = file.file_name.replace(/\.[^.]+$/u, "");
        worlds.set(name, [...worlds.get(name) ?? [], file]);
    }
    return [...worlds].map(([name, grouped]) => ({ name, files: grouped }));
}

/** Lists the worlds saved on the server, and imports and deletes them. */
export function CampaignsCard({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const size = useFileSize();
    const serverGuid = view.state.server.server_guid;
    const [files, setFiles] = useState<V2File[] | null>(null);
    const [importing, setImporting] = useState(false);
    const [working, setWorking] = useState(false);
    const ready = isReady(view.state);
    const stopped = ready && view.state.status?.kind !== "RUNNING";
    const { report } = view;

    const load = useCallback(async () => {
        const result = await requestV2<V2File[]>(serverGuid, "saves");
        if (result.ok) setFiles(result.data);
        else report("campaigns", result);
    }, [report, serverGuid]);
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready]);

    /** Uploads the chosen files one after another, stopping at the first refusal. */
    async function upload(chosen: File[]) {
        const exists = (file: File) => files?.some((saved) => saved.file_name === file.name);
        if (chosen.some(exists) && !window.confirm(t("campaigns.replaceConfirm", { names: chosen.filter(exists).map((file) => file.name).join(", ") }))) return;
        setImporting(false);
        setWorking(true);
        report("campaigns", { text: t("campaigns.importing") });
        for (const file of chosen) {
            const result = await requestV2(serverGuid, `saves?${new URLSearchParams({ file_name: file.name })}`, exists(file) ? "PUT" : "POST", file);
            if (result.ok) continue;
            report("campaigns", { code: result.code, text: `${file.name}: ${t(`error.${result.code}`)}` });
            setWorking(false);
            return load();
        }
        report("campaigns", { text: t("campaigns.imported") });
        setWorking(false);
        return load();
    }

    /** Deletes every file of one confirmed world. */
    async function remove(world: World) {
        if (!window.confirm(t("campaigns.deleteConfirm", { name: world.name }))) return;
        setWorking(true);
        view.clearNotice();
        for (const file of world.files) {
            const result = await requestV2(serverGuid, "saves", "DELETE", { file_name: file.file_name });
            if (!result.ok) report("campaigns", result);
        }
        setWorking(false);
        return load();
    }

    const worlds = files && groupWorlds(files);
    return <Card headingId="campaigns-heading" icon={Save} title={t("campaigns.title")} actions={<>
        <button type="button" disabled={!ready || working} onClick={() => setImporting(true)} className={buttonClass}><Upload className="size-4" aria-hidden="true" />{t("campaigns.import")}</button>
        <NotAvailableYet compact><button type="button" className={buttonClass}><Download className="size-4" aria-hidden="true" />{t("campaigns.export")}</button></NotAvailableYet>
    </>}>
        {blocked && <p className="mb-3 text-sm leading-6 text-foreground-muted">{blocked}</p>}
        <ActionNotice view={view} place="campaigns" className="mb-3" />
        {worlds?.length === 0 && <p className={emptyClass}>{t("campaigns.empty")}</p>}
        {worlds !== null && worlds.length > 0 && <ul className={listClass}>{worlds.map((world) => <li key={world.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0"><p className="text-sm font-medium break-words">{world.name}</p><p className="mt-1 text-sm text-foreground-muted">{size(world.files.reduce((bytes, file) => bytes + file.size_bytes, 0))}</p></div>
            <div className="flex gap-2">
                <NotAvailableYet compact><button type="button" className={buttonClass}>{t("campaigns.use")}</button></NotAvailableYet>
                <button type="button" disabled={!stopped || working} title={stopped ? undefined : t("campaigns.stopFirst")} aria-label={t("campaigns.delete", { name: world.name })} onClick={() => remove(world)} className={`${iconButtonClass} hover:!text-red-300`}><Trash2 aria-hidden="true" className="size-4" /></button>
            </div>
        </li>)}</ul>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            {ready && !stopped && <p className="text-xs leading-5 text-foreground-muted">{t("campaigns.stopFirst")}</p>}
            <div className="ml-auto flex flex-wrap gap-2">
                <button type="button" disabled={!ready || working} onClick={() => { view.clearNotice(); void load(); }} className={buttonClass}><RefreshCw aria-hidden="true" className="size-4" />{t("campaigns.refresh")}</button>
                <NotAvailableYet compact><button type="button" className={buttonClass}><Sparkles aria-hidden="true" className="size-4" />{t("campaigns.new")}</button></NotAvailableYet>
            </div>
        </div>
        {importing && <ImportSaveDialog onClose={() => setImporting(false)} onImport={upload} />}
    </Card>;
}

/** Picks the files of one world and checks them before they are sent. */
function ImportSaveDialog({ onClose, onImport }: { onClose: () => void; onImport: (files: File[]) => void }) {
    const { t } = useTranslations("server-v2");
    const [files, setFiles] = useState<File[]>([]);
    const tooLarge = files.some((file) => file.size > V2_MAX_FILE_BYTES);
    return <Modal title={t("campaigns.importTitle")} onClose={onClose}>
        <div className="mt-5 space-y-4">
            <p className="text-sm leading-6 text-foreground-muted">{t("campaigns.importHelp")}</p>
            <NotAvailableYet><label className="block text-sm">{t("campaigns.name")}<input className={`${inputClass} mt-2`} /></label></NotAvailableYet>
            <label className="block text-sm">{t("campaigns.files")}<input type="file" multiple accept=".sav,.json" onChange={(event) => setFiles([...event.target.files ?? []])} className={`${inputClass} mt-2 file:mr-3 file:border-0 file:bg-gold/10 file:px-3 file:py-2 file:text-gold`} /></label>
            {tooLarge && <p role="alert" className="text-sm text-red-200">{t("campaigns.tooLarge")}</p>}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={files.length === 0 || tooLarge} onClick={() => onImport(files)} className={primaryButtonClass}>{t("campaigns.import")}</button>
        </div>
    </Modal>;
}
