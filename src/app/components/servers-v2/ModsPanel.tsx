"use client";

import { ArrowDown, ArrowUp, FlaskConical, Puzzle, RefreshCw, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { V2Mod } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { packMod } from "./pack-mod";
import { RestartOffer } from "./RestartOffer";
import { buttonClass, emptyClass, iconButtonClass, listClass, primaryButtonClass } from "./styles";
import { ActionNotice, Card, UploadBar } from "./ui";
import { isReady, type ServerView } from "./use-server";
import { useUpload } from "./use-upload";

/** The mods tab: uploads mods, orders them, switches them on and off, and names the one that stopped the game. */
export function ModsPanel({ view, blocked }: { view: ServerView; /** Why files are out of reach, or null. */ blocked: string | null }) {
    const { t } = useTranslations("server-v2");
    const { server, status } = view.state;
    const serverGuid = server.server_guid;
    const ready = isReady(view.state);
    const [mods, setMods] = useState<V2Mod[] | null>(null);
    const [working, setWorking] = useState(false);
    const [waiting, setWaiting] = useState(false);
    const { progress, upload } = useUpload(serverGuid);
    const folder = useRef<HTMLInputElement>(null);
    const { report } = view;

    /** Shows the mods the server has now and returns them, or reports why it cannot and returns null. */
    const load = useCallback(async () => {
        const result = await requestV2<V2Mod[]>(serverGuid, "mods");
        if (!result.ok) {
            report("mods", result);
            return null;
        }
        setMods(result.data);
        return result.data;
    }, [report, serverGuid]);
    // A game that stops or gets going says which mod was to blame, so every new status loads the list again.
    useEffect(() => {
        if (!ready) return;
        const timer = setTimeout(load, 0);
        return () => clearTimeout(timer);
    }, [load, ready, status?.kind]);

    /** Carries out one change and shows the list it leaves. */
    async function change(method: "PATCH" | "DELETE", body: object) {
        setWorking(true);
        view.clearNotice("mods");
        const result = await requestV2(serverGuid, "mods", method, body);
        if (result.ok) setWaiting(true);
        else report("mods", result);
        await load();
        setWorking(false);
    }

    /** Swaps a mod with its neighbour. */
    function move(from: number, to: number) {
        const order = mods!.map(({ file_name }) => file_name);
        [order[from], order[to]] = [order[to], order[from]];
        void change("PATCH", { load_order: order });
    }

    /** Uploads the chosen folder and says what came of it. */
    async function add(files: File[]) {
        setWorking(true);
        view.clearNotice("mods");
        const outcome = await install(files);
        if (outcome) report("mods", outcome);
        setWorking(false);
    }

    /** Packs a folder and uploads it, after a question if it replaces a mod; returns what to tell the viewer, or null when nothing was uploaded. */
    async function install(files: File[]) {
        const mod = await packMod(files).catch(() => "unreadable" as const);
        if (mod === "unreadable") return { error: true, text: t("error.UPLOAD_BROKEN") };
        if (mod === null) return { error: true, text: t("mods.notAMod") };
        const current = await load();
        if (current === null) return null;
        if (current.some(({ file_name }) => file_name === mod.id) && !window.confirm(t("mods.replaceConfirm", { name: mod.id }))) return null;
        const refused = await upload("mods", [{ name: mod.id, file: mod.archive }]);
        await load();
        if (refused) return { error: true, text: `${mod.id}: ${t(`error.${refused.code}`)}` };
        setWaiting(true);
        return { text: `${t("mods.uploaded", { name: mod.id })}${mod.runsOnServer ? "" : ` ${t("mods.dataOnly")}`}` };
    }

    const failed = mods?.find((mod) => mod.failed && mod.enabled);
    const locked = !ready || working;
    return <Card headingId="mods-heading" icon={Puzzle} title={t("mods.title")}
        description={<span className="flex items-center gap-1.5"><FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />{t("mods.experimental")}</span>}
        actions={<>
            <button type="button" disabled={locked} onClick={() => { view.clearNotice("mods"); void load(); }} className={buttonClass}><RefreshCw className="size-4" aria-hidden="true" />{t("mods.refresh")}</button>
            <button type="button" disabled={locked} onClick={() => folder.current!.click()} className={primaryButtonClass}><Upload className="size-4" aria-hidden="true" />{t("mods.upload")}</button>
            <input ref={folder} type="file" hidden {...{ webkitdirectory: "" }} onChange={({ target }) => { const files = [...target.files ?? []]; target.value = ""; if (files.length > 0) void add(files); }} />
        </>}>
        <p className="mb-3 text-sm leading-6 text-foreground-muted">{t("mods.players")}</p>
        {blocked && <p className="mb-3 text-sm leading-6 text-foreground-muted">{blocked}</p>}
        {failed && <p role="alert" className="mb-3 max-w-xl rounded-md border border-crimson/50 bg-crimson/10 px-3 py-2 text-sm leading-6 text-red-200">{t("mods.failed", { name: failed.file_name })}</p>}
        <ActionNotice view={view} place="mods" className="mb-3" />
        {progress && <UploadBar label={t("mods.uploading")} progress={progress} />}
        {waiting && <div className="mb-3"><RestartOffer view={view} place="mods" onRestarted={() => setWaiting(false)} /></div>}
        {mods?.length === 0 && <p className={emptyClass}>{t("mods.empty")}</p>}
        {mods !== null && mods.length > 0 && <ol className={listClass}>{mods.map(({ file_name: name, enabled }, index) => <li key={name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className={`min-w-0 text-sm font-medium break-words ${enabled ? "" : "text-foreground-muted line-through"}`}>{name}</p>
            <div className="flex items-center gap-2">
                <button type="button" disabled={locked || index === 0} aria-label={t("mods.up", { name })} onClick={() => move(index, index - 1)} className={iconButtonClass}><ArrowUp aria-hidden="true" className="size-4" /></button>
                <button type="button" disabled={locked || index === mods.length - 1} aria-label={t("mods.down", { name })} onClick={() => move(index, index + 1)} className={iconButtonClass}><ArrowDown aria-hidden="true" className="size-4" /></button>
                <button type="button" disabled={locked} onClick={() => change("PATCH", { file_name: name, enabled: !enabled })} className={buttonClass}>{t(enabled ? "mods.disable" : "mods.enable")}</button>
                <button type="button" disabled={locked} aria-label={t("mods.delete", { name })} onClick={() => { if (window.confirm(t("mods.deleteConfirm", { name }))) void change("DELETE", { file_name: name }); }} className={`${iconButtonClass} hover:!text-red-300`}><Trash2 aria-hidden="true" className="size-4" /></button>
            </div>
        </li>)}</ol>}
    </Card>;
}
