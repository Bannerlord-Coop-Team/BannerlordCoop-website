"use client";

import { Download, Play, RefreshCw, Save, Sparkles, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { V2File } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { useFileSize } from "./format";
import { buttonClass, emptyClass, iconButtonClass, inputClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, Modal, NotAvailableYet } from "./ui";
import { uploadSave } from "./upload-save";
import { isReady, isRunning, type ServerView } from "./use-server";

type World = { name: string; files: V2File[] };
/** A chosen file and the name it gets on the server. */
type ImportedFile = { name: string; file: File };

/** What no campaign's name may hold: a file name's reserved characters, and dots, which mark a campaign's older copies. */
const RESERVED = /[<>:"/\\|?*.\p{Cc}]/u;
const MAX_NAME_LENGTH = 64;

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
    const [dialog, setDialog] = useState<"import" | "new" | null>(null);
    const [working, setWorking] = useState(false);
    const [uploading, setUploading] = useState<{ arrived: number; total: number } | null>(null);
    const leave = useRef<AbortController | null>(null);
    const ready = isReady(view.state);
    const stopped = ready && !isRunning(view.state);
    const { report, playCampaign } = view;

    /** Shows the saves the server has now and returns them, or reports why it cannot and returns null. */
    const load = useCallback(async () => {
        const result = await requestV2<V2File[]>(serverGuid, "saves");
        if (!result.ok) {
            report("campaigns", result);
            return null;
        }
        setFiles(result.data);
        return result.data;
    }, [report, serverGuid]);
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready]);
    // An upload nobody sees any more could replace a newer one.
    useEffect(() => () => leave.current?.abort(), []);

    /** What the viewer agrees to before the server restarts into another campaign. */
    function interruption() {
        return isRunning(view.state) ? `\n\n${t("campaigns.interrupts")}` : "";
    }

    /** Plays another campaign of the server. */
    async function select(name: string) {
        if (window.confirm(t("campaigns.useConfirm", { name }) + interruption()) && await playCampaign("select", name)) await load();
    }

    /** Starts a new campaign. */
    async function start(name: string) {
        setDialog(null);
        if (await playCampaign("new", name)) await load();
    }

    /** Imports a campaign's files under one name, after a question if some replace others. */
    async function importFiles(chosen: ImportedFile[]) {
        setDialog(null);
        view.clearNotice("campaigns");
        setWorking(true);
        if (await mayImport(chosen)) await upload(chosen);
        setWorking(false);
    }

    /** Whether the files may go to the server: its current saves are known, and those of the same name may be replaced. */
    async function mayImport(chosen: ImportedFile[]) {
        const saved = await load();
        if (saved === null) return false;
        const replaced = saved.map(({ file_name }) => file_name).filter((name) => chosen.some((file) => file.name === name));
        if (replaced.length === 0) return true;
        if (stopped) return window.confirm(t("campaigns.replaceConfirm", { names: replaced.join(", ") }));
        // A running game saves its world when it stops, and would overwrite the import.
        report("campaigns", { error: true, text: t("campaigns.stopFirst") });
        return false;
    }

    /** Uploads the files with a progress bar and says how it went. */
    async function upload(chosen: ImportedFile[]) {
        setUploading({ arrived: 0, total: chosen.reduce((bytes, { file }) => bytes + file.size, 0) });
        leave.current = new AbortController();
        const refused = await uploadAll(chosen, leave.current.signal);
        setUploading(null);
        await load();
        report("campaigns", refused ?? { text: t("campaigns.imported") });
    }

    /** Uploads the files one after another; the first refusal stops it and says which file it was. */
    async function uploadAll(chosen: ImportedFile[], left: AbortSignal) {
        for (const { name, file } of chosen) {
            const result = await uploadSave(serverGuid, name, file, left, (bytes) => setUploading((before) => before && { ...before, arrived: before.arrived + bytes }));
            if (!result.ok) return { error: true, text: `${name}: ${t(`error.${result.code}`)}` };
        }
        return null;
    }

    /** Deletes every file of one confirmed world. */
    async function remove(world: World) {
        if (!window.confirm(t("campaigns.deleteConfirm", { name: world.name }))) return;
        setWorking(true);
        view.clearNotice("campaigns");
        for (const file of world.files) {
            const result = await requestV2(serverGuid, "saves", "DELETE", { file_name: file.file_name });
            if (!result.ok) report("campaigns", result);
        }
        setWorking(false);
        return load();
    }

    const worlds = files && groupWorlds(files);
    return <Card headingId="campaigns-heading" icon={Save} title={t("campaigns.title")} actions={<>
        <button type="button" disabled={!ready || working} onClick={() => setDialog("import")} className={buttonClass}><Upload className="size-4" aria-hidden="true" />{t("campaigns.import")}</button>
        <NotAvailableYet compact><button type="button" className={buttonClass}><Download className="size-4" aria-hidden="true" />{t("campaigns.export")}</button></NotAvailableYet>
    </>}>
        {blocked && <p className="mb-3 text-sm leading-6 text-foreground-muted">{blocked}</p>}
        <ActionNotice view={view} place="campaigns" className="mb-3" />
        {uploading && <div className="mb-3 text-sm leading-6 text-foreground-muted">
            <p className="flex flex-wrap justify-between gap-x-3"><span role="status">{t("campaigns.importing")}</span><span className="tabular-nums">{size(uploading.arrived)} / {size(uploading.total)}</span></p>
            <progress className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-white/10 [&::-moz-progress-bar]:bg-gold [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:bg-gold" value={uploading.arrived} max={uploading.total || 1} aria-label={t("campaigns.importing")} />
        </div>}
        {worlds?.length === 0 && <p className={emptyClass}>{t("campaigns.empty")}</p>}
        {worlds !== null && worlds.length > 0 && <ul className={listClass}>{worlds.map((world) => <li key={world.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">{world.name}{isSelected(world) && <span className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs text-gold">{t("campaigns.current")}</span>}</p><p className="mt-1 text-sm text-foreground-muted">{size(world.files.reduce((bytes, file) => bytes + file.size_bytes, 0))}</p></div>
            <div className="flex gap-2">
                {!isSelected(world) && <button type="button" disabled={!ready || working} onClick={() => select(world.name)} className={buttonClass}><Play aria-hidden="true" className="size-4" />{t("campaigns.use")}</button>}
                <button type="button" disabled={!stopped || working} title={stopped ? undefined : t("campaigns.stopFirst")} aria-label={t("campaigns.delete", { name: world.name })} onClick={() => remove(world)} className={`${iconButtonClass} hover:!text-red-300`}><Trash2 aria-hidden="true" className="size-4" /></button>
            </div>
        </li>)}</ul>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            {ready && !stopped && <p className="text-xs leading-5 text-foreground-muted">{t("campaigns.stopFirst")}</p>}
            <div className="ml-auto flex flex-wrap gap-2">
                <button type="button" disabled={!ready || working} onClick={() => { view.clearNotice("campaigns"); void load(); }} className={buttonClass}><RefreshCw aria-hidden="true" className="size-4" />{t("campaigns.refresh")}</button>
                <button type="button" disabled={!ready || working} onClick={() => setDialog("new")} className={buttonClass}><Sparkles aria-hidden="true" className="size-4" />{t("campaigns.new")}</button>
            </div>
        </div>
        {dialog === "import" && <ImportSaveDialog onClose={() => setDialog(null)} onImport={importFiles} />}
        {dialog === "new" && <NewCampaignDialog interrupts={isRunning(view.state)} onClose={() => setDialog(null)} onStart={start} />}
    </Card>;
}

/** Whether the server plays this world from its next start. */
function isSelected(world: World): boolean {
    return world.files.some((file) => file.selected);
}

/** Whether a new or imported campaign may be called this. */
function isCampaignName(name: string): boolean {
    return name.length > 0 && name.length <= MAX_NAME_LENGTH && name === name.trim() && !RESERVED.test(name);
}

/** The field for a campaign's name, with what a name may not hold. */
function CampaignNameField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
    const { t } = useTranslations("server-v2");
    const id = useId();
    return <div>
        <label className="block text-sm">{t("campaigns.name")}<input value={value} maxLength={MAX_NAME_LENGTH} autoComplete="off" spellCheck={false} aria-describedby={id} onChange={(event) => onChange(event.target.value)} className={`${inputClass} mt-2`} /></label>
        <p id={id} className="mt-2 text-xs leading-5 text-foreground-muted">{t("campaigns.nameHelp")}</p>
    </div>;
}

/** Names a new campaign and says what starting it does. */
function NewCampaignDialog({ interrupts, onClose, onStart }: { interrupts: boolean; onClose: () => void; onStart: (name: string) => void }) {
    const { t } = useTranslations("server-v2");
    const [name, setName] = useState("");
    return <Modal title={t("campaigns.new")} onClose={onClose}>
        <form onSubmit={(event) => { event.preventDefault(); if (isCampaignName(name)) onStart(name); }}>
            <div className="mt-5 space-y-4">
                <p className="text-sm leading-6 text-foreground-muted">{t("campaigns.newHelp")}{interrupts && ` ${t("campaigns.interrupts")}`}</p>
                <CampaignNameField value={name} onChange={setName} />
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
                <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
                <button type="submit" disabled={!isCampaignName(name)} className={primaryButtonClass}>{t("campaigns.start")}</button>
            </div>
        </form>
    </Modal>;
}

/** Picks the files of one campaign, a save and its session if it has one, and names it. */
function ImportSaveDialog({ onClose, onImport }: { onClose: () => void; onImport: (files: ImportedFile[]) => void }) {
    const { t } = useTranslations("server-v2");
    const [name, setName] = useState("");
    const [files, setFiles] = useState<File[]>([]);
    const [save, ...otherSaves] = files.filter((file) => file.name.endsWith(".sav"));
    const complete = save !== undefined && otherSaves.length === 0 && files.length <= 2;

    /** Keeps the chosen files and suggests the save's own name. */
    function choose(chosen: File[]) {
        setFiles(chosen);
        setName(chosen.find((file) => file.name.endsWith(".sav"))?.name.slice(0, -".sav".length).replaceAll(".", "-") ?? "");
    }

    return <Modal title={t("campaigns.importTitle")} onClose={onClose}>
        <div className="mt-5 space-y-4">
            <p className="text-sm leading-6 text-foreground-muted">{t("campaigns.importHelp")}</p>
            <label className="block text-sm">{t("campaigns.files")}<input type="file" multiple accept=".sav,.json" onChange={(event) => choose([...event.target.files ?? []])} className={`${inputClass} mt-2 file:mr-3 file:border-0 file:bg-gold/10 file:px-3 file:py-2 file:text-gold`} /></label>
            <CampaignNameField value={name} onChange={setName} />
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={!complete || !isCampaignName(name)} onClick={() => onImport(files.map((file) => ({ name: name + (file === save ? ".sav" : ".json"), file })))} className={primaryButtonClass}>{t("campaigns.import")}</button>
        </div>
    </Modal>;
}
