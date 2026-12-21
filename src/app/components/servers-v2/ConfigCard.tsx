"use client";

import { strToU8, zipSync } from "fflate";
import { Download, RefreshCw, SlidersHorizontal, Upload } from "lucide-react";
import { useState } from "react";
import { V2_CONFIG_FILES, type V2ConfigFile } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { GameSettingsForm } from "./GameSettingsForm";
import { buttonClass, inputClass, primaryButtonClass, segmentedButtonClass, segmentedGroupClass } from "./styles";
import { ActionNotice, Card, Modal, NotAvailableYet, SaveBar } from "./ui";
import { isReady, type ServerView } from "./use-server";

type ConfigFile = (typeof V2_CONFIG_FILES)[number];
type Texts = Record<ConfigFile, string>;

/** Edits, imports and exports the server's two config files. */
export function ConfigCard({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const serverGuid = view.state.server.server_guid;
    const ready = isReady(view.state);
    const [mode, setMode] = useState<"form" | "json">("form");
    const [saved, setSaved] = useState<Texts | null>(null);
    const [draft, setDraft] = useState<Texts | null>(null);
    const [importing, setImporting] = useState(false);
    const [working, setWorking] = useState(false);
    const changed = V2_CONFIG_FILES.filter((file) => draft?.[file] !== saved?.[file]);

    /** Reads both files; one that does not exist yet reads as empty. Null when the API refused. */
    async function read(): Promise<Texts | null> {
        const texts = {} as Texts;
        for (const file of V2_CONFIG_FILES) {
            const result = await requestV2<V2ConfigFile>(serverGuid, `config/${file}`);
            if (!result.ok && result.code !== "NOT_FOUND") {
                view.report("config", result);
                return null;
            }
            texts[file] = result.ok ? result.data.content : "";
        }
        return texts;
    }

    /** Loads the files into the editor, dropping unsaved edits. */
    async function load() {
        setWorking(true);
        view.clearNotice("config");
        const texts = await read();
        setWorking(false);
        if (texts === null) return;
        setSaved(texts);
        setDraft(texts);
    }

    /** Opens the raw files, loading them the first time. */
    function showJson() {
        setMode("json");
        if (saved === null && ready) void load();
    }

    /** Writes one file; the host refuses a server config the game could not read and calls that a runtime failure. */
    async function write(file: ConfigFile, content: string): Promise<boolean> {
        const result = await requestV2(serverGuid, `config/${file}`, "PUT", { content });
        if (result.ok) return true;
        view.report("config", { error: true, text: `${file}: ${t(result.code === "RUNTIME_FAILURE" ? "config.invalid" : `error.${result.code}`, { name: result.saveName ?? "" })}` });
        return false;
    }

    /** Saves every changed file, stopping at the first refusal. */
    async function save() {
        if (draft === null) return;
        setWorking(true);
        view.clearNotice("config");
        let current = saved!;
        for (const file of changed) {
            if (!await write(file, draft[file])) break;
            current = { ...current, [file]: draft[file] };
        }
        setSaved(current);
        setWorking(false);
        if (changed.every((file) => current[file] === draft[file])) view.report("config", { text: t("config.saved") });
    }

    /** Replaces one file with an uploaded one. */
    async function importFile(file: ConfigFile, upload: File) {
        setImporting(false);
        setWorking(true);
        view.clearNotice("config");
        const written = await write(file, await upload.text());
        setWorking(false);
        if (!written) return;
        if (saved !== null) await load();
        view.report("config", { text: t("config.saved") });
    }

    /** Downloads both files as one ZIP. */
    async function exportFiles() {
        setWorking(true);
        view.clearNotice("config");
        const texts = await read();
        setWorking(false);
        if (texts === null) return;
        const present = V2_CONFIG_FILES.filter((file) => texts[file] !== "");
        const url = URL.createObjectURL(new Blob([new Uint8Array(zipSync(Object.fromEntries(present.map((file) => [file, strToU8(texts[file])]))))], { type: "application/zip" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "BannerlordCoop-configuration.zip";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1_000);
    }

    return <Card headingId="config-heading" icon={SlidersHorizontal} flush title={t("config.title")} description={t("config.description")} actions={<>
        <button type="button" disabled={!ready || working} onClick={() => setImporting(true)} className={buttonClass}><Upload className="size-4" aria-hidden="true" />{t("config.import")}</button>
        <button type="button" disabled={!ready || working} onClick={exportFiles} className={buttonClass}><Download className="size-4" aria-hidden="true" />{t("config.export")}</button>
    </>}>
        <div className="p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div role="group" aria-label={t("config.mode")} className={segmentedGroupClass}>
                    <button type="button" aria-pressed={mode === "form"} onClick={() => setMode("form")} className={segmentedButtonClass}>{t("config.form")}</button>
                    <button type="button" aria-pressed={mode === "json"} onClick={showJson} className={segmentedButtonClass}>JSON</button>
                </div>
                <button type="button" disabled={!ready || working || mode === "form"} onClick={() => { if (changed.length === 0 || window.confirm(t("config.reloadConfirm"))) void load(); }} className={buttonClass}><RefreshCw aria-hidden="true" className="size-4" />{t("config.reload")}</button>
            </div>
            {blocked && <p className="mb-4 text-sm leading-6 text-foreground-muted">{blocked}</p>}
            <ActionNotice view={view} place="config" className="mb-4" />
            {mode === "form" && <NotAvailableYet><GameSettingsForm /></NotAvailableYet>}
            {mode === "json" && draft !== null && <p className="mb-4 text-xs leading-5 text-foreground-muted">{t("config.passwordHidden")}</p>}
            {mode === "json" && draft !== null && V2_CONFIG_FILES.map((file) => <label key={file} className="mb-4 block text-xs text-foreground-muted">{file}
                <textarea value={draft[file]} disabled={!ready || working} spellCheck={false} onChange={(event) => setDraft({ ...draft, [file]: event.target.value })} className="mt-2 min-h-64 w-full resize-y rounded-md border border-white/15 bg-background px-3 py-2.5 font-mono text-sm leading-7 text-foreground focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50" /></label>)}
        </div>
        <SaveBar buttonsAlways dirty={changed.length > 0} saving={working} disabled={!ready} hint={changed.join(", ")} saveLabel={t("config.save")} onDiscard={() => setDraft(saved)} onSave={save} />
        {importing && <ImportConfigDialog onClose={() => setImporting(false)} onImport={importFile} />}
    </Card>;
}

/** Picks which config file to replace and with what. */
function ImportConfigDialog({ onClose, onImport }: { onClose: () => void; onImport: (file: ConfigFile, upload: File) => void }) {
    const { t } = useTranslations("server-v2");
    const [file, setFile] = useState<ConfigFile>(V2_CONFIG_FILES[0]);
    const [upload, setUpload] = useState<File | null>(null);
    return <Modal title={t("config.importTitle")} onClose={onClose}>
        <div className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">{t("config.which")}<select value={file} onChange={(event) => setFile(event.target.value as ConfigFile)} className={`${inputClass} mt-2`}>{V2_CONFIG_FILES.map((name) => <option key={name}>{name}</option>)}</select></label>
            <p className="text-sm leading-6 text-foreground-muted">{t("config.importHelp", { file })}</p>
            <label className="block text-sm">{t("config.choose")}<input type="file" accept=".json" onChange={(event) => setUpload(event.target.files?.[0] ?? null)} className={`${inputClass} mt-2 file:mr-3 file:border-0 file:bg-gold/10 file:px-3 file:py-2 file:text-gold`} /></label>
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className={buttonClass}>{t("dialog.cancel")}</button>
            <button type="button" disabled={upload === null} onClick={() => onImport(file, upload!)} className={primaryButtonClass}>{t("config.import")}</button>
        </div>
    </Modal>;
}
