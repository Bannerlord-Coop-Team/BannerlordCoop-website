"use client";

import { strToU8, zipSync } from "fflate";
import { Download, RefreshCw, SlidersHorizontal, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { V2_CONFIG_FILES, type V2ConfigFile } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2, saveFile } from "./client";
import { invalidSettings, readConfig, type ConfigFile, type ConfigTexts, type GameSetting } from "./game-settings";
import { GameSettingsForm, useSettingProblem } from "./GameSettingsForm";
import { RestartOffer } from "./RestartOffer";
import { buttonClass, inputClass, primaryButtonClass, segmentedButtonClass, segmentedGroupClass } from "./styles";
import { ActionNotice, Card, DialogActions, Modal, SaveBar } from "./ui";
import { isReady, type ServerView } from "./use-server";

/** Edits, imports and exports the server's two config files. The form and the JSON editor change the same draft of their text. */
export function ConfigCard({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const serverGuid = view.state.server.server_guid;
    const ready = isReady(view.state);
    const [mode, setMode] = useState<"form" | "json">("form");
    /** The files as the server had them; a change to an older text is refused. */
    const [saved, setSaved] = useState<ConfigTexts | null>(null);
    const [draft, setDraft] = useState<ConfigTexts | null>(null);
    const [importing, setImporting] = useState(false);
    const [working, setWorking] = useState(false);
    const [waiting, setWaiting] = useState(false);
    const changed = V2_CONFIG_FILES.filter((file) => draft?.[file] !== saved?.[file]);
    const invalid = saved && draft ? invalidSettings(saved, draft) : [];
    const unreadable = changed.filter((file) => readConfig(draft![file]) === null);
    const canSave = invalid.length === 0 && unreadable.length === 0;
    const { report, clearNotice } = view;

    /** Reads one file; one that does not exist yet reads as empty. Null when the API refused. */
    const read = useCallback(async (file: ConfigFile): Promise<string | null> => {
        const result = await requestV2<V2ConfigFile>(serverGuid, `config/${file}`);
        if (result.ok) return result.data.content;
        if (result.code === "NOT_FOUND") return "";
        // As a text, because it stays true until the files are read again, also once the server can be reached.
        report("config", { error: true, text: t(`error.${result.code}`) });
        return null;
    }, [report, serverGuid, t]);

    /** Reads both files, or null. */
    const readAll = useCallback(async (): Promise<ConfigTexts | null> => {
        const texts = {} as ConfigTexts;
        for (const file of V2_CONFIG_FILES) {
            const text = await read(file);
            if (text === null) return null;
            texts[file] = text;
        }
        return texts;
    }, [read]);

    /** Loads the files into the editor, dropping unsaved edits. */
    const load = useCallback(async () => {
        setWorking(true);
        clearNotice("config");
        const texts = await readAll();
        setWorking(false);
        if (texts === null) return;
        setSaved(texts);
        setDraft(texts);
    }, [clearNotice, readAll]);
    const missing = saved === null;
    useEffect(() => {
        if (!ready || !missing) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, missing, ready]);

    /** Writes one file, over the text it `replaces` or over whatever is there, and returns what the host made of it; null when it was refused. */
    async function write(file: ConfigFile, content: string, replaces?: string): Promise<string | null> {
        const result = await requestV2<V2ConfigFile>(serverGuid, `config/${file}`, "PUT", { content, replaces });
        if (!result.ok) {
            report("config", { error: true, text: `${file}: ${t(result.code === "INVALID_REQUEST" ? "config.invalid" : `error.${result.code}`, { name: result.saveName ?? "" })}` });
            return null;
        }
        setWaiting(true);
        return result.data.content;
    }

    /** Saves every changed file, stopping at the first refusal, which keeps its edits. */
    async function save() {
        setWorking(true);
        clearNotice("config");
        const current = { ...saved! };
        const edited = { ...draft! };
        for (const file of changed) {
            const text = await write(file, edited[file], current[file]);
            if (text === null) break;
            current[file] = text;
            edited[file] = text;
        }
        if (changed.every((file) => edited[file] === current[file])) report("config", { text: t("config.saved") });
        setSaved(current);
        setDraft(edited);
        setWorking(false);
    }

    /** Replaces one file with an uploaded one; unsaved edits to the other stay. */
    async function importFile(file: ConfigFile, upload: File) {
        setImporting(false);
        setWorking(true);
        clearNotice("config");
        const text = await write(file, await upload.text());
        setWorking(false);
        if (text === null) return;
        setSaved((texts) => texts && { ...texts, [file]: text });
        setDraft((texts) => texts && { ...texts, [file]: text });
        report("config", { text: t("config.saved") });
    }

    /** Downloads both files as one ZIP. */
    async function exportFiles() {
        setWorking(true);
        clearNotice("config");
        const texts = await readAll();
        setWorking(false);
        if (texts === null) return;
        const present = V2_CONFIG_FILES.filter((file) => texts[file] !== "");
        const zip = new Uint8Array(zipSync(Object.fromEntries(present.map((file) => [file, strToU8(texts[file])]))));
        saveFile("BannerlordCoop-configuration.zip", new Blob([zip], { type: "application/zip" }));
    }

    return <Card headingId="config-heading" icon={SlidersHorizontal} flush title={t("config.title")} description={t("config.description")} actions={<>
        <button type="button" disabled={!ready || working} onClick={() => setImporting(true)} className={buttonClass}><Upload className="size-4" aria-hidden="true" />{t("config.import")}</button>
        <button type="button" disabled={!ready || working} onClick={exportFiles} className={buttonClass}><Download className="size-4" aria-hidden="true" />{t("config.export")}</button>
    </>}>
        <div className="p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div role="group" aria-label={t("config.mode")} className={segmentedGroupClass}>
                    <button type="button" aria-pressed={mode === "form"} onClick={() => setMode("form")} className={segmentedButtonClass}>{t("config.form")}</button>
                    <button type="button" aria-pressed={mode === "json"} onClick={() => setMode("json")} className={segmentedButtonClass}>JSON</button>
                </div>
                <button type="button" disabled={!ready || working} onClick={() => { if (changed.length === 0 || window.confirm(t("config.reloadConfirm"))) void load(); }} className={buttonClass}><RefreshCw aria-hidden="true" className="size-4" />{t("config.reload")}</button>
            </div>
            {blocked && <p className="mb-4 text-sm leading-6 text-foreground-muted">{blocked}</p>}
            <ActionNotice view={view} place="config" className="mb-4" />
            {waiting && <div className="mb-4"><RestartOffer view={view} place="config" onRestarted={() => setWaiting(false)} /></div>}
            {draft === null && working && <p role="status" className="text-sm text-foreground-muted">{t("config.loading")}</p>}
            {mode === "form" && draft !== null && <GameSettingsForm draft={draft} disabled={!ready || working} onChange={setDraft} />}
            {mode === "json" && draft !== null && <JsonEditor draft={draft} unreadable={unreadable} invalid={invalid} disabled={!ready || working} onChange={setDraft} />}
        </div>
        <SaveBar buttonsAlways dirty={changed.length > 0} saving={working} disabled={!ready || !canSave} hint={canSave ? changed.join(", ") : t("config.fix")} saveLabel={t("config.save")} onDiscard={() => setDraft(saved)} onSave={save} />
        {importing && <ImportConfigDialog onClose={() => setImporting(false)} onImport={importFile} />}
    </Card>;
}

/** The text of both files, below what the game would not take of it. */
function JsonEditor({ draft, unreadable, invalid, disabled, onChange }: { draft: ConfigTexts; unreadable: ConfigFile[]; invalid: GameSetting[]; disabled: boolean; onChange: (draft: ConfigTexts) => void }) {
    const { t } = useTranslations("server-v2");
    const problem = useSettingProblem();
    return <>
        {unreadable.map((file) => <p key={file} role="alert" className="mb-2 text-sm leading-6 text-red-300">{t("config.unreadable", { file })}</p>)}
        {invalid.map((setting) => <p key={setting.key} role="alert" className="mb-2 text-sm leading-6 text-red-300">{setting.key}: {problem(setting)}</p>)}
        <p className="mb-4 text-xs leading-5 text-foreground-muted">{t("config.passwordHidden")}</p>
        {V2_CONFIG_FILES.map((file) => <label key={file} className="mb-4 block text-xs text-foreground-muted">{file}
            <textarea value={draft[file]} disabled={disabled} spellCheck={false} onChange={(event) => onChange({ ...draft, [file]: event.target.value })} className="mt-2 min-h-64 w-full resize-y rounded-md border border-white/15 bg-background px-3 py-2.5 font-mono text-sm leading-7 text-foreground focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50" /></label>)}
    </>;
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
        <DialogActions onCancel={onClose}>
            <button type="button" disabled={upload === null} onClick={() => onImport(file, upload!)} className={primaryButtonClass}>{t("config.import")}</button>
        </DialogActions>
    </Modal>;
}
