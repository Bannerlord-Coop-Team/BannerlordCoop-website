"use client";

import { useRouter } from "next/navigation";

import { Suspense, use, useContext, useEffect, useEffectEvent, useId, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from "react";
import { Download, FlaskConical, Lock, Menu, Puzzle, RefreshCw, Trash2, Upload } from "lucide-react";

import { useTranslations } from "@/app/lib/localization/client";
import { buildResumableModArchive, ModArchiveError } from "@/app/lib/hosting/server-mod-archive";
import { discardPreparedModArchive } from "@/app/lib/hosting/server-mod-upload-cache";
import {
    canChooseServerModRunsOn, canMoveServerMod, changedServerModRunsOn, enabledOwnerModCount, findServerMod, isOwnerMod, isPlayersOnlyAgainstDefault,
    moveServerMod, sameServerModOrder, serverModListFile, serverModLoadOrder, serverModsPlayersNeed, ServerModsError, setServerModRunsOn,
    toggleServerMod, serverModArchiveSize, serverModDependencyWarnings,
    type PendingServerModUpload, type ServerMod, type ServerModArchive, type ServerModCatalog, type ServerModListFile, type ServerModRunsOn, type ServerModsState, type ServerModUploadProgress,
} from "@/app/lib/hosting/server-mods";
import { createBrowserServerModCatalog } from "@/app/lib/hosting/server-mods-transport";
import { WAR_SAILS_MODULE } from "@/app/lib/hosting/war-sails";
import { MOD_INSTALLED_QUOTA_BYTES, MOD_MAXIMUM_ENABLED_OWNER_MODS } from "../../../../supabase/functions/_shared/server-mods-contract";
import { useServerWorkspaceSectionShown, WorkspaceMods } from "./ServerManagementWorkspace";
import { archiveProblemMessage, describeModIssue, lockedRunsOnMessage, modsErrorMessage } from "./server-mods-messages";
import { fileButtonClass, fileIconButtonClass, filePrimaryButtonClass } from "./server-file-styles";
import { WorkspaceCard, workspaceNoticeClass } from "./server-workspace-ui";

const badgeClass = "shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-xs font-medium text-foreground-muted";
/** The downloaded players' mod list, named like the configuration export. */
const MOD_LIST_FILE_NAME = "BannerlordCoop-mod-list.json";

/** The owner declined to replace an installed mod; nothing was sent. */
const CANCELLED = "cancelled";
/** Keyboard moves wait this long after the last arrow key so a run of steps saves once. */
const KEYBOARD_SAVE_DELAY_MS = 600;
/** Refusals that leave the saved list unchanged, so the panel can show it again without a reload. */
const PLAIN_REFUSALS = ["server_suspended", "mod_order_invalid", "mod_dependency_unsatisfied", "mod_reserved_id", "upload_busy", "unauthenticated", "server_not_found", "runner_unsupported"];

type Busy = null | "loading" | "deleting" | "preparing" | "uploading";
/** Whether the active campaign uses War Sails, known now or once the page's campaign reads finish. */
type CampaignWarSails = boolean | Promise<boolean>;
type Notice = { tone: "info" | "error"; text: string };

/** The managed page's Mods tab: owners and managers load the list when the tab first opens; others see why they cannot. */
export function ManagedServerMods({ serverId, canManage, warSails, beforeFirstStart }: { serverId: string; canManage: boolean; warSails?: CampaignWarSails; beforeFirstStart?: boolean }) {
    const router = useRouter();
    const shown = useServerWorkspaceSectionShown("Mods");
    const [catalog] = useState<ServerModCatalog>(() => createBrowserServerModCatalog());
    return <ServerModsPanel serverId={serverId} catalog={catalog} canEdit={canManage} active={shown} onChanged={() => router.refresh()} warSails={warSails} beforeFirstStart={beforeFirstStart} />;
}

/** Lists a server's mods and saves each load-order or enabled change as it is made; uploads and deletes use the same catalog. */
export function ServerModsPanel({ serverId, catalog, canEdit, active = true, onChanged, warSails = false, beforeFirstStart = false }: {
    serverId: string; catalog: ServerModCatalog; canEdit: boolean; active?: boolean; onChanged?: () => void; warSails?: CampaignWarSails; beforeFirstStart?: boolean;
}) {
    const { t } = useTranslations("managed-server");
    const { t: common } = useTranslations("server-common");
    const idPrefix = useId();
    const listRef = useRef<HTMLOListElement>(null);
    const uploadRef = useRef<HTMLInputElement>(null);
    const pendingFocusId = useRef<string | null>(null);
    const requested = useRef(false);
    const loadedRef = useRef<ServerModsState | null>(null);
    const draftRef = useRef<ServerMod[]>([]);
    const savingRef = useRef(false);
    const draggingRef = useRef(false);
    const keyboardSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [loaded, setLoaded] = useState<ServerModsState | null>(null);
    const [draft, setDraft] = useState<ServerMod[]>([]);
    const [busy, setBusy] = useState<Busy>(null);
    const [saving, setSaving] = useState(false);
    const [loadFailed, setLoadFailed] = useState<string | null>(null);
    // Only share confirmed state. Invalidate it while an edit or refresh is unresolved.
    const publish = useContext(WorkspaceMods)?.publish;
    useEffect(() => {
        if (!publish || !canEdit || !loaded || loadFailed || busy || saving) return;
        publish({ serverId, catalog: new Map(loaded.mods.map(mod => [mod.id.toLowerCase(), mod])) });
        return () => publish(null);
    }, [publish, serverId, canEdit, loaded, loadFailed, busy, saving]);
    const [progress, setProgress] = useState<ServerModUploadProgress | null>(null);
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [announcement, setAnnouncement] = useState("");
    const [notice, setNotice] = useState<Notice | null>(null);
    const [pendingUpload, setPendingUpload] = useState<PendingServerModUpload | null>(null);
    const [uploadName, setUploadName] = useState("");
    const changeId = useRef(0);
    const uploadController = useRef<AbortController | null>(null);
    useEffect(() => () => uploadController.current?.abort(), []);

    useEffect(() => {
        const id = pendingFocusId.current;
        if (id === null) return;
        pendingFocusId.current = null;
        [...listRef.current?.querySelectorAll<HTMLButtonElement>("[data-mod-handle]") ?? []].find(handle => handle.dataset.modHandle === id)?.focus();
    }, [draft]);

    /** Shows a list and keeps it readable by saves that finish later. */
    function updateDraft(next: ServerMod[]) {
        draftRef.current = next;
        setDraft(next);
    }

    /** Records a confirmed state without touching the shown list. */
    function recordConfirmed(state: ServerModsState) {
        loadedRef.current = state;
        setLoaded(state);
    }

    /** Replaces the list and any edits not yet saved with a confirmed state, clearing an earlier load failure and any drag. */
    function apply(state: ServerModsState) {
        recordConfirmed(state);
        updateDraft(state.mods);
        setLoadFailed(null);
        draggingRef.current = false;
        setDraggingId(null);
    }

    /** Whether the owner is mid-way through a drag or an arrow-key run, whose end saves the final order. */
    function editingOrder() {
        return draggingRef.current || keyboardSaveTimer.current !== null;
    }

    /** Uses the shared maintenance copy for the owner adapter's unavailable code. */
    function describeApiError(error: ServerModsError, changedRunsOn?: readonly ServerMod[]) {
        return error.code === "control_plane_unavailable"
            ? common("error.maintenance") : modsErrorMessage(error, t, changedRunsOn);
    }

    /** Reads the list; a failure shows the last confirmed list (if any) again and offers a retry. */
    async function load() {
        setBusy("loading");
        try {
            apply(await catalog.listServerMods(serverId));
            setPendingUpload(await catalog.pendingServerModUpload?.(serverId).catch(() => null) ?? null);
        } catch (error) {
            setLoadFailed(error instanceof ServerModsError && error.code === "server_suspended" ? t("state.suspended")
                : error instanceof ServerModsError ? describeApiError(error) : t("mods.error.other"));
            if (loadedRef.current) updateDraft(loadedRef.current.mods);
        } finally {
            setBusy(null);
        }
    }

    // Loads once, when the tab is first shown; later loads follow edits or the Refresh button.
    const loadOnce = useEffectEvent(() => {
        if (!active || !canEdit || requested.current) return;
        requested.current = true;
        void load();
    });
    useEffect(() => loadOnce(), [active, canEdit]);

    /** Runs one upload or delete; refusals that leave the list uncertain or stale reload it so the owner sees the truth. */
    async function change(kind: Exclude<Busy, null | "loading">, run: (report: (progress: ServerModUploadProgress) => void) => Promise<ServerModsState>, success: (state: ServerModsState) => string) {
        const id = ++changeId.current;
        setBusy(kind);
        setNotice(null);
        try {
            const state = await run(progress => { if (id === changeId.current) setProgress(progress); });
            if (id !== changeId.current) return;
            apply(state);
            setNotice({ tone: "info", text: success(state) });
            onChanged?.();
        } catch (error) {
            if (id !== changeId.current) return;
            if (error instanceof ServerModsError && error.code === CANCELLED) return;
            if (error instanceof ServerModsError && error.code === "upload_paused") {
                setNotice({ tone: "info", text: t("mods.uploadPaused") });
                return;
            }
            const message = error instanceof ServerModsError ? describeApiError(error) : error instanceof ModArchiveError ? archiveProblemMessage(error, t) : t("mods.error.other");
            setNotice({ tone: "error", text: message });
            if (!(error instanceof ModArchiveError)) await reconcile(error);
        } finally {
            if (id === changeId.current) {
                const pending = await catalog.pendingServerModUpload?.(serverId).catch(() => null);
                if (id === changeId.current) {
                    setPendingUpload(pending ?? null);
                    setProgress(null);
                    setBusy(null);
                }
            }
        }
    }

    /** Shows the saved list again after a failure: plain refusals reuse it; stale edits, unknown outcomes and a runner that refused a runs-on change reload it. */
    async function reconcile(error: unknown, changedRunsOn = false) {
        // A runner without players-only support means the list is out of date: a reload shows every mod locked.
        const staleRunner = changedRunsOn && error instanceof ServerModsError && error.code === "runner_unsupported";
        const unchanged = error instanceof ServerModsError && !error.retryable && PLAIN_REFUSALS.includes(error.code) && !staleRunner;
        if (unchanged && loadedRef.current) {
            updateDraft(loadedRef.current.mods);
            return;
        }
        await load();
    }

    /** Saves the shown order, enabled flags and runs-on choices, then again for edits made mid-save; only one save runs at a time. */
    async function persist() {
        if (savingRef.current || editingOrder() || !loadedRef.current || sameServerModOrder(draftRef.current, loadedRef.current.mods)) return;
        savingRef.current = true;
        setSaving(true);
        setNotice(null);
        let changedRunsOn: ServerMod[] = [];
        try {
            // An unfinished drag or arrow-key run is left to the save its end starts.
            for (let base = loadedRef.current; base && !editingOrder() && !sameServerModOrder(draftRef.current, base.mods); base = loadedRef.current) {
                const sent = draftRef.current;
                changedRunsOn = changedServerModRunsOn(sent, base.mods);
                const state = await catalog.saveServerModOrder(serverId, base.revision, serverModLoadOrder(sent, changedRunsOn));
                recordConfirmed(state);
                if (draftRef.current === sent) updateDraft(state.mods);
            }
            setNotice({ tone: "info", text: t("mods.saved") });
            onChanged?.();
        } catch (error) {
            setNotice({ tone: "error", text: error instanceof ServerModsError ? describeApiError(error, changedRunsOn) : t("mods.error.other") });
            await reconcile(error, changedRunsOn.length > 0);
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    }

    /** Saves once the owner pauses between arrow-key moves. */
    function persistSoon() {
        if (keyboardSaveTimer.current !== null) clearTimeout(keyboardSaveTimer.current);
        keyboardSaveTimer.current = setTimeout(() => {
            keyboardSaveTimer.current = null;
            void persist();
        }, KEYBOARD_SAVE_DELAY_MS);
    }

    // Saves an arrow-key run whose delay has not ended, so leaving the page right after a move keeps it.
    const flushKeyboardSave = useEffectEvent(() => {
        if (keyboardSaveTimer.current === null) return;
        clearTimeout(keyboardSaveTimer.current);
        keyboardSaveTimer.current = null;
        void persist();
    });
    useEffect(() => () => flushKeyboardSave(), []);

    /** Moves a mod in the draft and announces its new position for screen readers; returns whether it moved. */
    function move(fromIndex: number, toIndex: number): boolean {
        const next = moveServerMod(draft, fromIndex, toIndex);
        const moved = draft[fromIndex];
        const position = next.indexOf(moved);
        if (position === fromIndex) return false;
        updateDraft(next);
        setAnnouncement(t("mods.moved", { name: moved.name, position: position + 1, total: next.length }));
        return true;
    }

    /** Starts dragging from the handle, using the whole row as the drag preview. */
    function startDrag(event: DragEvent<HTMLButtonElement>, mod: ServerMod) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", mod.id);
        const row = event.currentTarget.closest("li");
        if (row) event.dataTransfer.setDragImage(row, 24, 24);
        draggingRef.current = true;
        setDraggingId(mod.id);
    }

    /** Reorders live while the dragged mod passes over another row. */
    function dragOver(event: DragEvent<HTMLLIElement>, index: number) {
        if (draggingId === null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const fromIndex = draft.findIndex(mod => mod.id === draggingId);
        if (fromIndex === index) return;
        move(fromIndex, index);
    }

    /** Moves the focused mod one step with the arrow keys as a drag alternative. */
    function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (step === 0) return;
        event.preventDefault();
        const id = draft[index].id;
        if (!move(index, index + step)) return;
        pendingFocusId.current = id;
        persistSoon();
    }

    /** Ends a drag and saves wherever the mod was left. */
    function endDrag() {
        draggingRef.current = false;
        setDraggingId(null);
        void persist();
    }

    /** Flips an owner mod and saves it, refusing to enable more than the control plane allows. */
    function toggle(mod: ServerMod) {
        if (!mod.enabled && enabledOwnerModCount(draftRef.current) >= MOD_MAXIMUM_ENABLED_OWNER_MODS) {
            setNotice({ tone: "error", text: t("mods.enabledLimit", { limit: MOD_MAXIMUM_ENABLED_OWNER_MODS }) });
            return;
        }
        updateDraft(toggleServerMod(draftRef.current, mod.id));
        void persist();
    }

    /** Sets where an owner mod runs and saves it; making a mod whose default is the server players-only asks first. */
    function chooseRunsOn(mod: ServerMod, runsOn: ServerModRunsOn) {
        if (isPlayersOnlyAgainstDefault({ ...mod, runsOn }) && !window.confirm(t("mods.runsOn.confirmPlayersOnly", { name: mod.name }))) return;
        updateDraft(setServerModRunsOn(draftRef.current, mod.id, runsOn));
        void persist();
    }

    /** Deletes an owner mod after the owner confirms. */
    function remove(mod: ServerMod) {
        if (!loaded || !window.confirm(t("mods.confirmDelete", { name: mod.name }))) return;
        void change("deleting", () => catalog.deleteServerMod(serverId, loaded.revision, mod.id), () => t("mods.deleted", { name: mod.name }));
    }

    /** Zips the picked module folder, confirms a replacement, uploads it and reports where it was installed. */
    async function upload(event: ChangeEvent<HTMLInputElement>) {
        const files = [...event.currentTarget.files ?? []];
        event.currentTarget.value = "";
        if (files.length === 0 || !loaded) return;
        const revision = loaded.revision;
        const picked: { archive?: ServerModArchive; replaced?: boolean } = {};
        await change("preparing", async report => {
            // Let the browser paint the preparing state between file reads and before compressing.
            const archive = picked.archive = await buildResumableModArchive(files, { yieldToBrowser: () => new Promise(resolve => setTimeout(resolve, 0)) });
            setUploadName(archive.manifest.name);
            const existing = findServerMod(loaded.mods, archive.manifest.id);
            picked.replaced = existing !== undefined;
            if (existing && !window.confirm(t("mods.confirmReplace", { name: existing.name, current: existing.version, version: archive.manifest.version }))) {
                if (archive.source) await discardPreparedModArchive(archive.source.id);
                throw new ServerModsError(CANCELLED);
            }
            setBusy("uploading");
            uploadController.current = new AbortController();
            return catalog.uploadServerMod(serverId, revision, archive, report, { signal: uploadController.current.signal });
        }, state => installedMessage(state, picked.archive!, picked.replaced === true));
    }

    async function resumeUpload(upload = pendingUpload) {
        if (!upload || !catalog.resumeServerModUpload) return;
        uploadController.current = new AbortController();
        setUploadName(upload.archive.manifest.name);
        await change("uploading", report => catalog.resumeServerModUpload!(serverId, report, { signal: uploadController.current!.signal }),
            state => installedMessage(state, upload.archive, upload.session?.replaces === true));
    }

    async function discardUpload() {
        if (!catalog.discardServerModUpload || pendingUpload?.completionStarted) return;
        // A late chunk or an aborted retry must not update this panel after a new selection.
        ++changeId.current;
        uploadController.current?.abort();
        setBusy("uploading");
        setProgress(null);
        setNotice(null);
        let verify = false;
        try {
            const result = await catalog.discardServerModUpload(serverId, pendingUpload ?? undefined);
            verify = result === "verify";
            if (result === "local") setNotice({ tone: "info", text: t("mods.discardLocal") });
        } catch {
            setNotice({ tone: "error", text: t("mods.error.browserStorage") });
        }
        const pending = await catalog.pendingServerModUpload?.(serverId).catch(() => null) ?? null;
        setPendingUpload(pending);
        if (verify && pending) await resumeUpload(pending);
        else setBusy(null);
    }

    /** Names the installed mod, saying when it replaced a version or was left disabled by a dependency or limit rule. */
    function installedMessage(state: ServerModsState, archive: ServerModArchive, replaced: boolean) {
        const mod = findServerMod(state.mods, archive.manifest.id);
        const values = { name: mod?.name ?? archive.manifest.name, version: archive.manifest.version };
        if (replaced) return t("mods.uploadReplaced", values);
        return mod && !mod.enabled ? t("mods.uploadInstalledDisabled", values) : t("mods.uploadInstalled", values);
    }

    const busyNow = busy !== null;
    // Refresh, upload and delete wait for pending saves so they start from the list the owner sees.
    const settled = !saving && loaded !== null && sameServerModOrder(draft, loaded.mods);

    const warningId = canEdit && beforeFirstStart ? `${idPrefix}-first-start` : undefined;
    return <WorkspaceCard headingId={`${idPrefix}-heading`} aria-busy={busyNow || saving} title={t("mods.heading")} icon={Puzzle} flush
        description={<span className="flex items-center gap-1.5"><FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />{t("mods.experimental")}</span>}
        actions={canEdit && <>
            <input ref={input => { uploadRef.current = input; if (input) input.webkitdirectory = true; }} type="file" hidden aria-label={t("mods.folderInput")} onChange={upload} />
            <button type="button" disabled={busyNow || !settled} onClick={() => void load()} className={fileButtonClass}><RefreshCw className="size-4" aria-hidden="true" />{t("mods.refresh")}</button>
            <button type="button" aria-describedby={warningId} disabled={busyNow || !settled || pendingUpload !== null} onClick={() => uploadRef.current?.click()} className={filePrimaryButtonClass}><Upload className="size-4" aria-hidden="true" />{t("mods.upload")}</button>
        </>}>
        {!canEdit && <p className="p-5 text-sm leading-6 text-foreground-muted">{t("mods.readOnly")}</p>}
        <div className="space-y-3 border-b border-white/10 px-5 py-3 empty:hidden">
            {warningId && <p id={warningId} className={workspaceNoticeClass}>{t("mods.firstStartWarning")}</p>}
            {loaded && <div className="space-y-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2"><span>{t("mods.storage")}</span><span className="text-foreground-muted">{t("mods.storageUsage", { used: modStorageSize(loaded.mods.filter(isOwnerMod).reduce((bytes, mod) => bytes + mod.sizeBytes, 0)) })}</span></div>
                <progress className="h-1.5 w-full accent-gold" value={loaded.mods.filter(isOwnerMod).reduce((bytes, mod) => bytes + mod.sizeBytes, 0)} max={MOD_INSTALLED_QUOTA_BYTES} aria-label={t("mods.storage")} />
                <p className="text-xs text-foreground-muted">{t("mods.limits")}</p>
            </div>}
            {loaded?.restartRequired && <p role="status" className={workspaceNoticeClass}>{t("mods.restartRequired")}</p>}
            {loaded && serverModDependencyWarnings(draft).map(({ key, mod, dependency, reason }) =>
                <p key={key} role="status" className={workspaceNoticeClass}>{t(`mods.dependency.${reason}`, {
                    mod, dependency, server: t("mods.runsOn.server"), players: t("mods.runsOn.players"),
                })}</p>)}
            {progress && <UploadProgress progress={progress} name={uploadName}
                onPause={progress.phase === "uploading" ? () => uploadController.current?.abort() : undefined}
                onCancel={canEdit && catalog.discardServerModUpload && !pendingUpload?.completionStarted && (progress.phase === "uploading" || progress.phase === "creating") ? () => void discardUpload() : undefined} />}
            {canEdit && !progress && pendingUpload && busy === null && <div className="space-y-2 rounded-lg border border-white/10 p-3">
                <p className="text-sm font-medium">{pendingUpload.archive.manifest.name}</p>
                {!pendingUpload.completionStarted && <p className="text-xs text-foreground-muted">{t("mods.uploadPaused")} {t("mods.uploadAmount", { sent: modStorageSize(pendingUpload.sentBytes ?? 0), total: modStorageSize(serverModArchiveSize(pendingUpload.archive)) })}</p>}
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void resumeUpload()} className={filePrimaryButtonClass}>{t(pendingUpload.completionStarted ? "mods.checkUpload" : "mods.resumeUpload")}</button>
                    {!pendingUpload.completionStarted && catalog.discardServerModUpload && <button type="button" onClick={() => void discardUpload()} className={fileButtonClass}>{t("mods.discardUpload")}</button>}
                </div>
            </div>}
            {busy === "preparing" && <p role="status" className="text-sm text-foreground-muted">{t("mods.phase.preparing")}</p>}
            {saving && <p role="status" className="text-sm text-foreground-muted">{t("mods.saving")}</p>}
            {notice && !saving && <p aria-live="polite" className={`text-sm ${notice.tone === "error" ? "text-red-300" : "text-foreground-muted"}`}>{notice.text}</p>}
        </div>
        {canEdit && loaded === null && <div className="p-5 text-sm text-foreground-muted">
            {loadFailed === null ? <p role="status">{t("mods.loading")}</p> : <>
                <p role="alert">{loadFailed}</p>
                <button type="button" disabled={busyNow} onClick={() => void load()} className={`${fileButtonClass} mt-3`}>{t("mods.retry")}</button>
            </>}
        </div>}
        {loaded !== null && <>
            {loadFailed !== null && <p role="alert" className="border-b border-white/10 px-5 py-3 text-sm text-red-300">{loadFailed}</p>}
            <ol ref={listRef} aria-label={t("mods.loadOrder")} className="divide-y divide-white/10">
                {draft.map((mod, index) => <ModRow key={mod.id} mod={mod} index={index} idPrefix={idPrefix} editable={canEdit && !busyNow} canDelete={settled} dragging={draggingId === mod.id}
                    onDragStart={event => startDrag(event, mod)} onDragEnd={endDrag} onDragOver={event => dragOver(event, index)}
                    onKeyDown={event => handleKey(event, index)} onToggle={() => toggle(mod)} onRunsOn={runsOn => chooseRunsOn(mod, runsOn)} onDelete={() => remove(mod)} />)}
            </ol>
            <p id={`${idPrefix}-reorder-help`} className="sr-only">{t("mods.reorderHelp")}</p>
            <Suspense fallback={null}><ModsPlayersNeed serverId={serverId} mods={loaded.mods} idPrefix={idPrefix} warSails={warSails} /></Suspense>
        </>}
        <p role="status" className="sr-only">{announcement}</p>
    </WorkspaceCard>;
}

/** One load-order row: position, handle or lock, name, runs-on choice and notes, badges, enabled switch and delete. */
function ModRow({ mod, index, idPrefix, editable, canDelete, dragging, onDragStart, onDragEnd, onDragOver, onKeyDown, onToggle, onRunsOn, onDelete }: {
    mod: ServerMod; index: number; idPrefix: string; editable: boolean; canDelete: boolean; dragging: boolean;
    onDragStart: (event: DragEvent<HTMLButtonElement>) => void; onDragEnd: () => void; onDragOver: (event: DragEvent<HTMLLIElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void; onToggle: () => void; onRunsOn: (runsOn: ServerModRunsOn) => void; onDelete: () => void;
}) {
    const { t } = useTranslations("managed-server");
    const checkboxId = `${idPrefix}-mod-${index}`;
    const movable = editable && canMoveServerMod(mod);
    const fixedCore = mod.pinned && !canMoveServerMod(mod);
    const owner = isOwnerMod(mod);
    return <li onDragOver={onDragOver} onDrop={event => event.preventDefault()} className={`flex items-center gap-3 px-3 py-3 sm:px-5 ${dragging ? "bg-gold/10 opacity-60" : ""}`}>
        <span className="w-6 shrink-0 text-right font-mono text-xs text-foreground-muted">{index + 1}</span>
        {movable
            ? <button type="button" draggable data-mod-handle={mod.id} aria-label={t("mods.reorder", { name: mod.name })} aria-describedby={`${idPrefix}-reorder-help`} onDragStart={onDragStart} onDragEnd={onDragEnd} onKeyDown={onKeyDown} className={`${fileIconButtonClass} cursor-grab active:cursor-grabbing`}><Menu className="size-4" aria-hidden="true" /></button>
            : <span className="inline-flex size-10 shrink-0 items-center justify-center text-foreground-muted/50" title={fixedCore ? t("mods.coreLocked") : undefined}>{fixedCore && <Lock className="size-4" aria-label={t("mods.coreLocked")} />}</span>}
        <div className="min-w-0 flex-1">
            <label htmlFor={checkboxId} title={mod.id} className={`block truncate text-sm ${editable && owner ? "cursor-pointer" : ""}`}>
                <span className={`font-medium ${mod.enabled ? "text-foreground" : "text-foreground-muted"}`}>{mod.name}</span>
                {mod.version && <span className="text-foreground-muted"> · {mod.version}</span>}
            </label>
            {owner && mod.runsOn !== undefined && <ModRunsOnChoice mod={mod} id={`${idPrefix}-runs-on-${index}`} editable={editable} onChange={onRunsOn} />}
            {mod.issues.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-foreground-muted">{mod.issues.map(issue => <li key={issue}>{describeModIssue(issue, t)}</li>)}</ul>}
        </div>
        {mod.pinned && <span className={badgeClass}>{t("mods.core")}</span>}
        <ModSwitch id={checkboxId} checked={mod.enabled} disabled={!editable || !owner} onChange={onToggle} />
        {editable && owner
            ? <button type="button" disabled={!canDelete} aria-label={t("mods.delete", { name: mod.name })} onClick={onDelete} className={`${fileIconButtonClass} hover:!text-red-300`}><Trash2 className="size-4" aria-hidden="true" /></button>
            : <span className="size-10 shrink-0" aria-hidden="true" />}
    </li>;
}

/** Says where an owner mod's code runs: a choice when the owner may change it, otherwise the fixed value and why. */
function ModRunsOnChoice({ mod, id, editable, onChange }: { mod: ServerMod; id: string; editable: boolean; onChange: (runsOn: ServerModRunsOn) => void }) {
    const { t } = useTranslations("managed-server");
    if (!canChooseServerModRunsOn(mod)) {
        return <p className="mt-1 flex items-center gap-1.5 text-xs text-foreground-muted"><Lock className="size-3 shrink-0" aria-hidden="true" />{lockedRunsOnMessage(mod, t)}</p>;
    }
    return <div className="mt-1 text-xs">
        <span className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="text-foreground-muted">{t("mods.runsOn.label")}</label>
            <select id={id} value={mod.runsOn} disabled={!editable} onChange={event => onChange(event.currentTarget.value as ServerModRunsOn)}
                className="rounded-sm border border-white/15 bg-background px-1.5 py-0.5 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50">
                <option value="server">{t("mods.runsOn.server")}</option>
                <option value="players">{t("mods.runsOn.players")}</option>
            </select>
        </span>
        {isPlayersOnlyAgainstDefault(mod) && <p className="mt-1 text-amber-200">{t("mods.runsOn.playersOnlyWarning")}</p>}
    </div>;
}

/**
 * Lists the mods every player must install, at their exact versions, from the saved list, and offers it as a JSON download.
 * A War Sails campaign also needs the War Sails DLC enabled, so it is listed first and added to the download after Coop.
 */
function ModsPlayersNeed({ serverId, mods, idPrefix, warSails }: { serverId: string; mods: readonly ServerMod[]; idPrefix: string; warSails: CampaignWarSails }) {
    const { t } = useTranslations("managed-server");
    const usesWarSails = typeof warSails === "boolean" ? warSails : use(warSails);
    const needed = serverModsPlayersNeed(mods);
    return <section aria-labelledby={`${idPrefix}-players-need`} className="border-t border-white/10 p-5">
        <h3 id={`${idPrefix}-players-need`} className="text-sm font-semibold">{t("mods.playersNeed.heading")}</h3>
        <p className="mt-1 text-sm leading-6 text-foreground-muted">{needed.length === 0 ? t("mods.playersNeed.none") : t("mods.playersNeed.exact")}</p>
        <p className="text-sm leading-6 text-foreground-muted">{t(usesWarSails ? "mods.playersNeed.warSails" : "mods.playersNeed.noDlc")}</p>
        {(needed.length > 0 || usesWarSails) && <ul className="mt-3 space-y-1.5 text-sm">
            {usesWarSails && <li key={WAR_SAILS_MODULE.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-medium text-foreground">{WAR_SAILS_MODULE.name}</span>
                <span className="font-mono text-xs text-foreground-muted">{WAR_SAILS_MODULE.id}</span>
            </li>}
            {needed.map(mod => <li key={mod.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-medium text-foreground">{mod.name}</span>
                <span className="font-mono text-xs text-foreground-muted">{mod.id} {mod.version}</span>
                {mod.runsOn === "players" && <span className={badgeClass}>{t("mods.playersNeed.playersOnly")}</span>}
            </li>)}
        </ul>}
        {(needed.length > 0 || usesWarSails) && <button type="button" onClick={() => downloadModList(serverModListFile(serverId, mods, new Date(), usesWarSails))} className={`${fileButtonClass} mt-4`}>
            <Download className="size-4" aria-hidden="true" />{t("mods.playersNeed.download")}
        </button>}
    </section>;
}

/** Saves the mod list as a pretty-printed JSON file through a temporary object URL. */
function downloadModList(file: ServerModListFile) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2) + "\n"], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = MOD_LIST_FILE_NAME;
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Shows the current upload phase, with a percentage while chunks are sent. */
function modStorageSize(bytes: number): string {
    const unit = bytes >= 1_000_000_000 ? "GB" : "MB";
    const value = bytes / (unit === "GB" ? 1_000_000_000 : 1_000_000);
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)} ${unit}`;
}

function UploadProgress({ progress, name, onPause, onCancel }: { progress: ServerModUploadProgress; name: string; onPause?: () => void; onCancel?: () => void }) {
    const { t } = useTranslations("managed-server");
    const percent = progress.totalBytes === 0 ? 0 : Math.floor(progress.sentBytes / progress.totalBytes * 100);
    const label = progress.phase === "uploading" ? t("mods.phase.uploading", { percent }) : t(`mods.phase.${progress.phase}`);
    return <div className="w-full space-y-2 rounded-lg border border-white/10 p-3" role="status">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">{name}</p>
            <div className="flex flex-wrap gap-2">
                {onPause && <button type="button" onClick={onPause} className={fileButtonClass}>{t("mods.pauseUpload")}</button>}
                {onCancel && <button type="button" onClick={onCancel} className={fileButtonClass}>{t("mods.cancelUpload")}</button>}
            </div>
        </div>
        <p className="text-sm text-foreground-muted">{label}</p>
        {progress.phase === "uploading" && <progress className="mt-2 h-1.5 w-full accent-gold" max={100} value={percent} aria-label={label} />}
        <p className="text-xs text-foreground-muted">{t("mods.uploadAmount", { sent: modStorageSize(progress.sentBytes), total: modStorageSize(progress.totalBytes) })}</p>
    </div>;
}

/** Renders a native checkbox as the site's gold toggle switch, keeping checkbox semantics and label clicks. */
function ModSwitch({ id, checked, disabled, onChange }: { id: string; checked: boolean; disabled: boolean; onChange: () => void }) {
    return <span className="relative inline-flex shrink-0">
        <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={onChange} className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
        <span aria-hidden="true" className={`pointer-events-none relative h-6 w-11 rounded-full border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-gold peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface peer-disabled:opacity-50 ${checked ? "border-gold bg-gold/80" : "border-white/20 bg-background"}`}>
            <span className={`absolute top-0.75 left-0 size-4 rounded-full bg-foreground shadow-sm transition-transform ${checked ? "translate-x-6" : "translate-x-0.5"}`} />
        </span>
    </span>;
}
