"use client";

import { unzipSync } from "fflate";
import { Download, Play, RefreshCw, Save, Sparkles, Trash2, Upload } from "lucide-react";
import { useId, useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { useFileSize } from "./format";
import { buttonClass, emptyClass, iconButtonClass, inputClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, Modal, UploadBar } from "./ui";
import type { NamedFile } from "./upload";
import { isReady, isRunning, type ServerView } from "./use-server";
import { useSaves } from "./use-saves";
import { useUpload } from "./use-upload";
import { groupWorlds, isSelected, isWhole, type World } from "./worlds";

/** What no campaign's name may hold: a file name's reserved characters, and dots, which mark a campaign's older copies. */
const RESERVED = /[<>:"/\\|?*.\p{Cc}]/u;
const MAX_NAME_LENGTH = 64;

/** Lists the worlds saved on the server, and plays, imports, exports and deletes them. */
export function CampaignsCard({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const size = useFileSize();
    const serverGuid = view.state.server.server_guid;
    const { files, load } = useSaves(view, "campaigns");
    const [dialog, setDialog] = useState<"import" | "export" | "new" | null>(null);
    const [working, setWorking] = useState(false);
    const [exporting, setExporting] = useState(false);
    const { progress, upload } = useUpload(serverGuid);
    const ready = isReady(view.state);
    const stopped = ready && !isRunning(view.state);
    const { report, playCampaign } = view;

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

    /** Downloads one campaign, which the server packs first. */
    async function exportSave(name: string) {
        setDialog(null);
        // Meanwhile the list would show the copy the server exports.
        setWorking(true);
        setExporting(true);
        await view.download("campaigns", "saves/export", "POST", { save_name: name });
        setExporting(false);
        setWorking(false);
    }

    /** Imports a campaign's files under one name, after a question if some replace others. */
    async function importFiles(chosen: NamedFile[]) {
        setDialog(null);
        view.clearNotice("campaigns");
        setWorking(true);
        if (await mayImport(chosen)) {
            const refused = await upload("saves", chosen);
            await load();
            report("campaigns", refused ? { error: true, text: `${refused.name}: ${t(`error.${refused.code}`)}` } : { text: t("campaigns.imported") });
        }
        setWorking(false);
    }

    /** Whether the files may go to the server: its current saves are known, and those of the same name may be replaced. */
    async function mayImport(chosen: NamedFile[]) {
        const saved = await load();
        if (saved === null) return false;
        const replaced = saved.map(({ file_name }) => file_name).filter((name) => chosen.some((file) => file.name === name));
        if (replaced.length === 0) return true;
        if (stopped) return window.confirm(t("campaigns.replaceConfirm", { names: replaced.join(", ") }));
        // A running game saves its world when it stops, and would overwrite the import.
        report("campaigns", { error: true, text: t("campaigns.stopFirst") });
        return false;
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
        <button type="button" disabled={!ready || working || !worlds?.some(isWhole)} onClick={() => setDialog("export")} className={buttonClass}><Download className="size-4" aria-hidden="true" />{t("campaigns.export")}</button>
    </>}>
        {blocked && <p className="mb-3 text-sm leading-6 text-foreground-muted">{blocked}</p>}
        <ActionNotice view={view} place="campaigns" className="mb-3" />
        {exporting && <p role="status" className="mb-3 text-sm leading-6 text-foreground-muted">{t("campaigns.exporting")}</p>}
        {progress && <UploadBar label={t("campaigns.importing")} progress={progress} />}
        {worlds?.length === 0 && <p className={emptyClass}>{t("campaigns.empty")}</p>}
        {worlds !== null && worlds.length > 0 && <ul className={listClass}>{worlds.map((world) => <li key={world.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">{world.name}{isSelected(world) && <span className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs text-gold">{t("campaigns.current")}</span>}</p><p className="mt-1 text-sm text-foreground-muted">{size(world.files.reduce((bytes, file) => bytes + file.size_bytes, 0))}</p></div>
            <div className="flex gap-2">
                {!isSelected(world) && isWhole(world) && <button type="button" disabled={!ready || working} onClick={() => select(world.name)} className={buttonClass}><Play aria-hidden="true" className="size-4" />{t("campaigns.use")}</button>}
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
        {dialog === "export" && worlds !== null && <ExportSaveDialog worlds={worlds.filter(isWhole)} running={view.state.status?.kind === "RUNNING"} onClose={() => setDialog(null)} onExport={exportSave} />}
        {dialog === "new" && <NewCampaignDialog interrupts={isRunning(view.state)} onClose={() => setDialog(null)} onStart={start} />}
    </Card>;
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

/** Picks the campaign to download and says how current it will be. */
function ExportSaveDialog({ worlds, running, onClose, onExport }: { worlds: readonly World[]; running: boolean; onClose: () => void; onExport: (name: string) => void }) {
    const { t } = useTranslations("server-v2");
    const played = worlds.find(isSelected);
    const [name, setName] = useState((played ?? worlds[0]).name);
    return <Modal title={t("campaigns.export")} onClose={onClose}>
        <div className="mt-5 space-y-4">
            <p className="text-sm leading-6 text-foreground-muted">{t("campaigns.exportHelp")}</p>
            <label className="block text-sm">{t("campaigns.name")}<select value={name} onChange={(event) => setName(event.target.value)} className={`${inputClass} mt-2`}>{worlds.map((world) => <option key={world.name}>{world.name}</option>)}</select></label>
            {running && name === played?.name && <p className="text-sm leading-6">{t("campaigns.exportPlayed")}</p>}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" onClick={() => onExport(name)} className={primaryButtonClass}>{t("download.button")}</button>
        </div>
    </Modal>;
}

/** The files to import: what was chosen, or the content of a chosen .zip, as an export makes it; none if that is broken. */
async function unpack(chosen: File[]): Promise<File[]> {
    const [zip] = chosen;
    if (chosen.length !== 1 || !zip.name.endsWith(".zip")) return chosen;
    try {
        return Object.entries(unzipSync(new Uint8Array(await zip.arrayBuffer()))).map(([name, content]) => new File([content.slice()], name));
    } catch {
        return [];
    }
}

/** Picks the files of one campaign, a save and its session if it has one, and names it. */
function ImportSaveDialog({ onClose, onImport }: { onClose: () => void; onImport: (files: NamedFile[]) => void }) {
    const { t } = useTranslations("server-v2");
    const [name, setName] = useState("");
    /** Null until something was chosen. */
    const [files, setFiles] = useState<File[] | null>(null);
    const [save, ...otherSaves] = files?.filter((file) => file.name.endsWith(".sav")) ?? [];
    const complete = files !== null && save !== undefined && otherSaves.length === 0 && files.length <= 2;

    /** Keeps the chosen files and suggests the save's own name. */
    async function choose(chosen: File[]) {
        const unpacked = await unpack(chosen);
        setFiles(unpacked);
        setName(unpacked.find((file) => file.name.endsWith(".sav"))?.name.slice(0, -".sav".length).replaceAll(".", "-") ?? "");
    }

    return <Modal title={t("campaigns.importTitle")} onClose={onClose}>
        <div className="mt-5 space-y-4">
            <p className="text-sm leading-6 text-foreground-muted">{t("campaigns.importHelp")}</p>
            <label className="block text-sm">{t("campaigns.files")}<input type="file" multiple accept=".zip,.sav,.json" onChange={(event) => choose([...event.target.files ?? []])} className={`${inputClass} mt-2 file:mr-3 file:border-0 file:bg-gold/10 file:px-3 file:py-2 file:text-gold`} /></label>
            {files !== null && !complete && <p role="alert" className="text-sm leading-6 text-red-300">{t("campaigns.wrongFiles")}</p>}
            <CampaignNameField value={name} onChange={setName} />
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={!complete || !isCampaignName(name)} onClick={() => onImport(files!.map((file) => ({ name: name + (file === save ? ".sav" : ".json"), file })))} className={primaryButtonClass}>{t("campaigns.import")}</button>
        </div>
    </Modal>;
}
