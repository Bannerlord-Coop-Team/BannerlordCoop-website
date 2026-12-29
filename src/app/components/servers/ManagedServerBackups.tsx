"use client";

import { DiscordSupportText } from "@/app/components/ui/DiscordSupportLink";
import { DISCORD_SUPPORT_URL } from "../../../../supabase/functions/_shared/discord-support";
import { useTranslations } from "@/app/lib/localization/client";
import type { Translator } from "@/app/lib/localization/types";


import {
    ACTIVE_BACKUP_JOB_STATES,
    canManageServerBackups,
    canRequestServerBackupRestore,
    latestServerBackupAt,
    partitionServerBackups,
    restoreDisabledReason,
    visibleBackupJob,
} from "@/app/components/servers/managed-server-backup-policy";
import { useManagedServerPolling } from "@/app/components/servers/ManagedServerPollingProvider";
import type {
    MyServerBackupJob,
    MyServerBackupStatus,
    MyServerBackupSummary,
    MyServerRestorableSaveGeneration,
    MyServerSaveGenerationSummary,
    MyServerSummary,
} from "@/app/lib/control-plane/types";
import { manageServerBackup } from "@/app/servers/managed-server-backup-actions";
import type { ManagedServerBackupInput } from "@/app/servers/managed-server-backup-input";
import {
    clearManagedServerBackupIntent,
    managedServerBackupIntentKey,
    readManagedServerBackupIntent,
    retainManagedServerBackupIntent,
    storeManagedServerBackupIntent,
} from "@/app/servers/managed-server-backup-intent";
import { Archive, ChevronDown, Database, LoaderCircle, RotateCcw } from "lucide-react";
import { fileButtonClass, fileDangerButtonClass, filePrimaryButtonClass } from "./server-file-styles";
import { WorkspaceCard, workspaceEmptyClass, workspaceListClass, workspaceNoticeClass, workspaceSubheadingClass } from "./server-workspace-ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition } from "react";

/** Backup history that failed to load is re-read this many times, this far apart, before the notice stays. */
const MAXIMUM_LOAD_RETRIES = 5;
const LOAD_RETRY_MILLISECONDS = 10_000;
const GAME_OBSERVATION_MAX_AGE_MILLISECONDS = 6 * 60_000;

const TERMINAL_JOB_STATES = new Set(["succeeded", "failed", "cancelled"]);
const TRANSITIONAL_SERVER_STATES = new Set([
    "provisioning",
    "configuring",
    "starting",
    "stopping",
    "maintenance",
    "updating",
    "deletion-pending",
    "deleting",
    "deleted",
    "suspended",
    "unknown",
]);
// Dates carry a zone label because they render in UTC on the server and the viewer's zone after hydration.
const BACKUP_TIME_FORMAT: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
};
const subscribeToTimeZone = () => () => undefined;
// Relative ages ("4 minutes ago") follow the clock while the page stays open.
const subscribeToClock = (onChange: () => void) => {
    const interval = window.setInterval(onChange, 30_000);
    return () => window.clearInterval(interval);
};
const currentMinute = () => Math.floor(Date.now() / 60_000) * 60_000;

/** The active campaign's current save and earlier autosaves, as read for this page. */
export type ManagedServerAutosaves = {
    saveId: string;
    campaignName: string | null;
    items: readonly MyServerSaveGenerationSummary[];
};

type ManagedServerBackupsProps = {
    userId: string;
    server: MyServerSummary;
    backups: readonly MyServerBackupSummary[];
    status: MyServerBackupStatus | null;
    loadError?: string;
    autosaves?: ManagedServerAutosaves | null;
    autosaveLoadError?: string;
};

// Keys backup state to the current account and server.
export function ManagedServerBackups(props: ManagedServerBackupsProps) {
    const intentKey = managedServerBackupIntentKey(props.userId, props.server.serverId);
    return <ManagedServerBackupsSession key={intentKey} {...props} intentKey={intentKey} />;
}

// Resolves the viewer's IANA time zone, falling back to UTC when the runtime reports none.
function browserTimeZone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

// Uses UTC for server HTML and hydration, then the viewer's own time zone.
function useViewerTimeZone() {
    return useSyncExternalStore(subscribeToTimeZone, browserTimeZone, () => "UTC");
}

// Omits relative ages from server HTML and hydration, then reads the viewer's clock once a minute.
function useCurrentMinute() {
    return useSyncExternalStore(subscribeToClock, currentMinute, () => null);
}

// Identifies an autosave row as a request and feedback target, distinct from backup IDs.
function autosaveTarget(generation: MyServerRestorableSaveGeneration) {
    return `autosave:${generation}`;
}

// Identifies the control that sent a retained request.
function intentTarget(intent: ManagedServerBackupInput) {
    if (intent.action === "create-backup") return "create";
    return intent.action === "restore-backup" ? intent.backupId : autosaveTarget(intent.generation);
}

// Presents durable backup operations and localized restore confirmations.
function ManagedServerBackupsSession({
    userId,
    intentKey,
    server,
    backups,
    status,
    loadError,
    autosaves,
    autosaveLoadError,
}: ManagedServerBackupsProps & { intentKey: string }) {
    const { t, number, date, locale } = useTranslations("managed-server");
    const timeZone = useViewerTimeZone();
    const now = useCurrentMinute();
    const expiredListId = useId();
    const autosaveHeadingId = useId();
    const backupListHeadingId = useId();
    const restoreMessages = { expired: t("backupReason.expired"), inProgress: t("backupReason.inProgress"), installedBuildUnknown: t("backupReason.installedBuildUnknown"), backupBuildUnknown: t("backupReason.backupBuildUnknown"), buildMismatch: t("backupReason.buildMismatch"), unknown: t("backupReason.unknown", { supportLink: DISCORD_SUPPORT_URL }) };
    const [intentReady, setIntentReady] = useState(false);
    const [storageError, setStorageError] = useState(false);
    const [isPending, startTransition] = useTransition();
    const [pending, setPending] = useState<{ id: string; retry: boolean } | null>(null);
    const [retainedIntent, setRetainedIntent] = useState<ManagedServerBackupInput | null>(null);
    const [feedback, setFeedback] = useState<{ target: string; text: string; jobId?: string } | null>(null);
    const [watchedJobIds, setWatchedJobIds] = useState<ReadonlySet<string>>(() => new Set());
    const [showExpired, setShowExpired] = useState(false);
    const retainedIntentRef = useRef<ManagedServerBackupInput | null>(null);
    const polledJobIds = useRef(new Set<string>());
    const autosaveJobs = useRef(new Map<string, MyServerRestorableSaveGeneration>());
    const router = useRouter();
    const loadRetries = useRef(0);
    const {
        session: pollingSession,
        timedOutSession,
        attachJob,
        beginPolling,
        endPolling,
    } = useManagedServerPolling();

    useEffect(() => {
        if (!loadError) { loadRetries.current = 0; return; }
        if (loadRetries.current >= MAXIMUM_LOAD_RETRIES) return;
        // History that failed to load reloads itself a few times instead of asking the owner to refresh.
        const timer = window.setTimeout(() => {
            loadRetries.current += 1;
            router.refresh();
        }, LOAD_RETRY_MILLISECONDS);
        return () => window.clearTimeout(timer);
    }, [loadError, backups, status, router]);
    const activeJob = status?.job && ACTIVE_BACKUP_JOB_STATES.has(status.job.state) ? status.job : null;
    // Progress seen on this page makes the job's eventual outcome worth reporting.
    if (activeJob !== null && !watchedJobIds.has(activeJob.jobId)) {
        setWatchedJobIds(new Set(watchedJobIds).add(activeJob.jobId));
    }
    // Outcomes of older jobs are history, not news: report only jobs requested or watched here.
    const shownJob = visibleBackupJob(status?.job, watchedJobIds);
    const currentServer = status === null ? server : {
        ...server,
        operationState: status.operationState,
        observedGameState: status.observedGameState,
        updatedAt: status.updatedAt,
    };
    const serverIsRunning = currentServer.observedGameState === "running"
        || currentServer.operationState === "running";
    // Earlier autosaves are swapped in only while the server is both meant to be and seen to be stopped.
    const serverIsStopped = currentServer.operationState === "stopped"
        && currentServer.observedGameState === "stopped";
    const autosaveStopHint = currentServer.operationState === "drifted" && currentServer.observedGameState === "stopped"
        && currentServer.runtimeInsight?.desiredState === "stopped"
        ? t("controls.stoppedAwaitingServerCheck") : t("autosaves.stopTheGameServerBeforeLoadingAnEarlierAutosave");
    const canManage = canManageServerBackups(server.accessRole);
    const statusIsStale = timedOutSession?.serverId === server.serverId
        && timedOutSession.statusSource === "backup"
        && !(status?.job != null
            && status.job.jobId === timedOutSession.jobId
            && TERMINAL_JOB_STATES.has(status.job.state));
    const observedAt = Date.parse(server.runtimeInsight?.observedAt ?? "");
    // The observation timestamp belongs to the server summary, so require both reads to agree.
    const gameObservedRunning = !statusIsStale
        && pollingSession?.serverId === server.serverId
        && pollingSession.statusSource === "backup"
        && pollingSession.jobId === activeJob?.jobId
        && server.observedGameState === "running"
        && status?.observedGameState === "running"
        && status.updatedAt === server.updatedAt
        && now !== null
        && observedAt >= now - GAME_OBSERVATION_MAX_AGE_MILLISECONDS
        && observedAt < now + 60_000;

    useEffect(() => {
        const timeout = window.setTimeout(() => {
            try {
                const intent = readManagedServerBackupIntent(window.sessionStorage, intentKey, server.serverId);
                retainedIntentRef.current = intent;
                setRetainedIntent(intent);
                setIntentReady(true);
            } catch {
                setStorageError(true);
            }
        }, 0);
        return () => window.clearTimeout(timeout);
    }, [intentKey, server.serverId]);

    useEffect(() => {
        if (activeJob === null || polledJobIds.current.has(activeJob.jobId)) return;
        const timeout = window.setTimeout(() => {
            if (polledJobIds.current.has(activeJob.jobId)) return;
            if (pollingSession !== null) {
                if (
                    pollingSession.serverId === server.serverId
                    && pollingSession.statusSource === "backup"
                    && pollingSession.jobId === null
                ) {
                    polledJobIds.current.add(activeJob.jobId);
                    attachJob(server.serverId, activeJob.jobId);
                }
                return;
            }
            polledJobIds.current.add(activeJob.jobId);
            beginPolling(server.serverId, currentServer.updatedAt, activeJob.jobId, "backup");
        }, 0);
        return () => window.clearTimeout(timeout);
    }, [
        activeJob,
        attachJob,
        beginPolling,
        currentServer.updatedAt,
        pollingSession,
        server.serverId,
    ]);

    useEffect(() => {
        const job = status?.job;
        if (
            pollingSession?.serverId !== server.serverId
            || pollingSession.statusSource !== "backup"
            || pollingSession.jobId === null
            || job?.jobId !== pollingSession.jobId
            || !TERMINAL_JOB_STATES.has(job.state)
        ) return;
        const timeout = window.setTimeout(() => endPolling(server.serverId), 0);
        return () => window.clearTimeout(timeout);
    }, [endPolling, pollingSession, server.serverId, status?.job]);

    useEffect(() => {
        const job = status?.job;
        const generation = job ? autosaveJobs.current.get(job.jobId) : undefined;
        if (!job || generation === undefined || !TERMINAL_JOB_STATES.has(job.state)) return;
        // A loaded autosave reshuffles the autosave slots and adds a safety backup. A refused one
        // re-read the server's autosaves first. Either way, read both lists again.
        autosaveJobs.current.delete(job.jobId);
        router.refresh();
        if (job.state === "succeeded") return;
        const timeout = window.setTimeout(() => setFeedback({
            target: autosaveTarget(generation),
            text: t("autosaves.theAutosaveWasNotLoadedTheListNowShowsTheServerS"),
        }), 0);
        return () => window.clearTimeout(timeout);
    }, [router, status?.job, t]);

    const wasStopped = useRef(serverIsStopped);
    useEffect(() => {
        const becameStopped = serverIsStopped && !wasStopped.current;
        wasStopped.current = serverIsStopped;
        // The game autosaves while shutting down; show those autosaves before one can be loaded.
        if (becameStopped && autosaves) router.refresh();
    }, [autosaves, router, serverIsStopped]);

    const busy = !intentReady || storageError || isPending
        || (pollingSession !== null && retainedIntent === null)
        || activeJob !== null
        || TRANSITIONAL_SERVER_STATES.has(currentServer.operationState);
    const pendingBackupId = pending?.id ?? null;
    // A first submission in flight is not an unconfirmed outcome; only show reconciliation once it is.
    const showRetainedNotice = retainedIntent !== null && (pending === null || pending.retry);

    // Formats a backup timestamp with a zone label in the viewer's time zone after hydration.
    function formatTime(value: string) {
        return date(value, { ...BACKUP_TIME_FORMAT, timeZone });
    }

    // Records a job requested or reconciled on this page so its outcome can be reported.
    function watchJob(jobId: string) {
        setWatchedJobIds((current) => current.has(jobId) ? current : new Set(current).add(jobId));
    }

    // Persists the existing backup intent before dispatch or reconciliation.
    function rememberIntent(intent: ManagedServerBackupInput | null, resolved?: ManagedServerBackupInput) {
        try {
            if (intent !== null) {
                storeManagedServerBackupIntent(window.sessionStorage, intentKey, intent);
            } else if (resolved !== undefined) {
                clearManagedServerBackupIntent(window.sessionStorage, intentKey, resolved);
            }
            retainedIntentRef.current = intent;
            setRetainedIntent(intent);
            return true;
        } catch {
            setStorageError(true);
            return false;
        }
    }

    // Dispatches a retained backup request and reports its outcome beside the control that sent it.
    function submitIntent(
        intent: ManagedServerBackupInput,
        pendingId: string,
        { retry = false }: { retry?: boolean } = {},
    ) {
        if (!canManage || loadError || !intentReady || storageError || isPending) return;
        // Persist before dispatch: the response or polling refresh can remove this component.
        if (!rememberIntent(intent)) return;
        const feedbackTarget = retry ? "create" : pendingId;
        setFeedback(null);
        setPending({ id: pendingId, retry });
        startTransition(async () => {
            try {
                const result = await manageServerBackup(intent, userId);
                // Unconfirmed outcomes are reconciled beside Create backup, so they are reported there.
                setFeedback(result.ok
                    ? { target: feedbackTarget, text: result.message, jobId: result.jobId }
                    : { target: result.retrySameRequest ? "create" : feedbackTarget, text: result.message });
                if (result.ok) {
                    rememberIntent(null, intent);
                    watchJob(result.jobId);
                    if (intent.action === "restore-save-generation") autosaveJobs.current.set(result.jobId, intent.generation);
                    polledJobIds.current.add(result.jobId);
                    beginPolling(server.serverId, intent.expectedUpdatedAt, result.jobId, "backup");
                } else if (result.retrySameRequest) {
                    beginPolling(server.serverId, intent.expectedUpdatedAt, undefined, "backup");
                } else {
                    rememberIntent(null, intent);
                }
            } catch {
                setFeedback({ target: "create", text: t("backups.theSubmissionOutcomeCouldNotBeConfirmedRetryThisRequest") });
                beginPolling(server.serverId, intent.expectedUpdatedAt, undefined, "backup");
            } finally {
                setPending(null);
            }
        });
    }

    // Confirms the brief interruption of a running server before creating a backup intent.
    function submitCreateBackup() {
        if (retainedIntentRef.current !== null) return;
        if (serverIsRunning && !window.confirm([
            t("backups.createABackupNow"),
            t("backups.theServerIsRunningItWillSaveStopBrieflyAndStartAgain"),
        ].join("\n\n"))) return;
        const candidate: ManagedServerBackupInput = {
            serverId: server.serverId,
            action: "create-backup",
            expectedUpdatedAt: currentServer.updatedAt,
            requestId: crypto.randomUUID(),
        };
        submitIntent(
            retainManagedServerBackupIntent(retainedIntentRef.current, candidate),
            "create",
        );
    }

    // Confirms destructive save restoration before retaining its request.
    function submitRestore(backup: MyServerBackupSummary) {
        if (retainedIntentRef.current !== null) return;
        if (!window.confirm([
            t("backups.restoreTheSaveFromCreatedat", { createdAt: formatTime(backup.createdAt) }),
            t("backups.currentCampaignProgressWillBeReplacedHostingWillFirstSave"),
            currentServer.observedGameState === "running"
                || (currentServer.observedGameState === "unknown" && currentServer.operationState === "suspended")
                ? t("backups.restoreRunningGame")
                : t("backups.theServerWillRemainStoppedAfterTheSelectedSaveValidates"),
            t("backups.theInstalledGameAndModVersionsWillNotChange"),
        ].join("\n\n"))) return;

        const candidate: ManagedServerBackupInput = {
            serverId: server.serverId,
            backupId: backup.backupId,
            action: "restore-backup",
            expectedUpdatedAt: currentServer.updatedAt,
            requestId: crypto.randomUUID(),
        };
        submitIntent(
            retainManagedServerBackupIntent(retainedIntentRef.current, candidate),
            backup.backupId,
        );
    }

    // Confirms replacing the current save with an earlier autosave before retaining its request.
    function submitAutosaveRestore(item: EarlierAutosave) {
        if (retainedIntentRef.current !== null || !autosaves) return;
        if (!window.confirm([
            t("autosaves.loadTheAutosaveFromDate", { date: formatTime(item.lastModifiedAt) }),
            t("autosaves.aSafetyBackupOfTheCurrentSaveIsTakenFirst"),
        ].join("\n\n"))) return;

        const candidate: ManagedServerBackupInput = {
            serverId: server.serverId,
            saveId: autosaves.saveId,
            generation: item.generation,
            action: "restore-save-generation",
            // The load is refused if this slot no longer holds the autosave named in the confirmation.
            expectedLastModifiedAt: item.lastModifiedAt,
            expectedUpdatedAt: currentServer.updatedAt,
            requestId: crypto.randomUUID(),
        };
        submitIntent(
            retainManagedServerBackupIntent(retainedIntentRef.current, candidate),
            autosaveTarget(item.generation),
        );
    }

    // Retries the exact retained backup request without creating a new identity.
    function retryPendingRequest() {
        const intent = retainedIntentRef.current;
        if (intent === null) return;
        submitIntent(intent, intentTarget(intent), { retry: true });
    }

    const { current: currentBackups, expired: expiredBackups } = partitionServerBackups(backups);
    const currentAutosave = autosaves?.items.find((item) => item.generation === "current") ?? null;
    const earlierAutosaves = (autosaves?.items ?? []).filter(isEarlierAutosave);
    const renderedBackupIds = new Set([...currentBackups, ...(showExpired ? expiredBackups : [])]
        .map((backup) => backup.backupId)
        .concat(earlierAutosaves.map((item) => autosaveTarget(item.generation))));
    // An acceptance note is superseded once that job's own outcome is shown.
    const currentFeedback = feedback?.jobId !== undefined && shownJob?.jobId === feedback.jobId && TERMINAL_JOB_STATES.has(shownJob.state)
        ? null : feedback;
    // Row results stay beside their restore button; anything else stays beside Create backup.
    const rowFeedback = currentFeedback !== null && currentFeedback.target !== "create" && renderedBackupIds.has(currentFeedback.target)
        ? currentFeedback : null;
    const controlFeedback = currentFeedback !== null && rowFeedback === null ? currentFeedback : null;
    const lastBackupAt = latestServerBackupAt(backups);

    // Formats an autosave's save time, age and size on one line.
    function renderAutosaveDetails(item: MyServerSaveGenerationSummary) {
        return (
            <p className="mt-1 text-sm text-foreground-muted">
                <time dateTime={item.lastModifiedAt}>{formatTime(item.lastModifiedAt)}</time>
                {now !== null && <>
                    <span aria-hidden="true"> · </span>
                    {formatRelativeTime(item.lastModifiedAt, now, locale)}
                </>}
                <span aria-hidden="true"> · </span>
                {formatByteCount(item.byteSize, number, t)}
            </p>
        );
    }

    // Renders one earlier autosave with its load control and any result for that row.
    function renderEarlierAutosave(item: EarlierAutosave) {
        const target = autosaveTarget(item.generation);
        const isRestoring = pendingBackupId === target;
        return (
            <li key={item.generation} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                        {item.generation === "backup1" ? t("autosaves.earlierAutosave1") : t("autosaves.earlierAutosave2")}
                    </p>
                    {renderAutosaveDetails(item)}
                    {rowFeedback?.target === target && (
                        <p role="status" className="mt-2 max-w-2xl text-xs leading-5 text-foreground">
                            {rowFeedback.text}
                        </p>
                    )}
                </div>
                {canManage && (
                    <button
                        type="button"
                        disabled={
                            busy
                            || Boolean(loadError)
                            || retainedIntent !== null
                            || !serverIsStopped
                        }
                        onClick={() => submitAutosaveRestore(item)}
                        title={retainedIntent !== null
                            ? t("backups.reconcileThePendingBackupRequestFirst")
                            : serverIsStopped ? undefined : autosaveStopHint}
                        className={`${fileDangerButtonClass} shrink-0`}
                    >
                        <RotateCcw aria-hidden="true" className={`size-4 ${isRestoring ? "animate-pulse" : ""}`} />
                        {isRestoring ? t("backups.submitting") : t("autosaves.loadAutosave")}
                    </button>
                )}
            </li>
        );
    }

    // Renders one retained backup with its restore control and any result for that row.
    function renderBackup(backup: MyServerBackupSummary) {
        const canRestore = canManage && canRequestServerBackupRestore(backup);
        const isRestoring = pendingBackupId === backup.backupId;
        const reason = restoreDisabledReason(backup, restoreMessages);
        return (
            <li key={backup.backupId} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-foreground">
                            {formatBackupType(backup.backupType, t)}
                        </p>
                        <BackupState state={backup.restoreState} />
                    </div>
                    <p className="mt-1 text-sm text-foreground-muted">
                        <time dateTime={backup.createdAt}>{formatTime(backup.createdAt)}</time>
                        <span aria-hidden="true"> · </span>
                        {formatByteCount(backup.byteSize, number, t)}
                        <span aria-hidden="true"> · </span>
                        <span className="text-foreground-dim">{t("backups.retainedUntilDate", { date: formatTime(backup.retentionExpiresAt) })}</span>
                    </p>
                    {backup.restoredAt !== null && (
                        <p className="mt-1 text-xs text-foreground-dim">
                            {t("backups.lastRestoredDate", { date: formatTime(backup.restoredAt) })}
                        </p>
                    )}
                    {reason && (
                        <p className="mt-1 text-xs text-foreground-dim">
                            <DiscordSupportText message={reason} label={t("support.discord")} />
                        </p>
                    )}
                    {rowFeedback?.target === backup.backupId && (
                        <p role="status" className="mt-2 max-w-2xl text-xs leading-5 text-foreground">
                            {rowFeedback.text}
                        </p>
                    )}
                </div>
                {canManage && (
                    <button
                        type="button"
                        disabled={
                            busy
                            || !canRestore
                            || retainedIntent !== null
                        }
                        onClick={() => submitRestore(backup)}
                        title={retainedIntent !== null
                            ? t("backups.reconcileThePendingBackupRequestFirst")
                            : reason}
                        className={`${fileDangerButtonClass} shrink-0`}
                    >
                        <RotateCcw aria-hidden="true" className={`size-4 ${isRestoring ? "animate-pulse" : ""}`} />
                        {isRestoring ? t("backups.submitting") : t("backups.restoreSave")}
                    </button>
                )}
            </li>
        );
    }

    const createAction = canManage ? (
        <button
            type="button"
            disabled={
                busy
                || Boolean(loadError)
                || retainedIntent !== null
            }
            onClick={submitCreateBackup}
            className={filePrimaryButtonClass}
        >
            <Archive aria-hidden="true" className={`size-4 ${pendingBackupId === "create" ? "animate-pulse" : ""}`} />
            {pendingBackupId === "create" ? t("backups.submitting") : t("backups.createBackup")}
        </button>
    ) : (
        <span className="text-sm text-foreground-muted">{t("backups.readOnlyAccess")}</span>
    );

    return (
        <WorkspaceCard id="server-backups" headingId="server-backups-heading" title={t("files.backupsAndRestore")} icon={Database} actions={createAction}
            description={shownJob === null && lastBackupAt !== null && !loadError ? t("backups.lastBackupDate", { date: formatTime(lastBackupAt) }) : undefined}>
            <div className="space-y-5">
                {storageError && (
                    <p role="alert" className="rounded-md border border-crimson/50 bg-crimson/10 px-3 py-2 text-sm text-red-200">
                        {t("backups.backupRequestRecoveryStorageIsUnavailableOrInvalidMutationsAre")}</p>
                )}
                {loadError && (
                    <p role="status" className={workspaceNoticeClass}>
                        {loadError}
                    </p>
                )}

                {shownJob !== null && <BackupJobStatus job={shownJob} gameObservedRunning={gameObservedRunning} />}

                {statusIsStale && (
                    <div className={`flex flex-wrap items-center justify-between gap-3 ${workspaceNoticeClass}`}>
                        <p role="status">{t("backups.automaticStatusUpdatesHavePausedTheOperationMayStillBeRunning")}</p>
                        <button
                            type="button"
                            onClick={() => beginPolling(server.serverId, currentServer.updatedAt, activeJob?.jobId, "backup")}
                            className={fileButtonClass}
                        >
                            {t("backups.refreshStatusAndResumeUpdates")}</button>
                    </div>
                )}

                <div aria-live="polite" className="empty:hidden">
                    {showRetainedNotice && retainedIntent !== null ? (
                        <div className={`flex flex-wrap items-center justify-between gap-3 ${workspaceNoticeClass}`}>
                            <div className="min-w-0 flex-1 space-y-1">
                                <p>{retainedIntent.action === "create-backup"
                                    ? t("backups.wereConfirmingYourBackupRequest")
                                    : t("backups.wereConfirmingYourRestoreRequest")}</p>
                                {controlFeedback && <p className="text-foreground-muted">{controlFeedback.text}</p>}
                            </div>
                            <button
                                type="button"
                                disabled={isPending || !intentReady || storageError || !canManage || Boolean(loadError)}
                                onClick={retryPendingRequest}
                                className={fileButtonClass}
                            >
                                {pending?.retry ? t("backups.reconciling") : t("backups.retryPendingRequest")}
                            </button>
                        </div>
                    ) : controlFeedback && (
                        <p className="text-sm leading-6 text-foreground">{controlFeedback.text}</p>
                    )}
                </div>

                {(autosaves || autosaveLoadError) && (
                    <section aria-labelledby={autosaveHeadingId} className="space-y-3">
                        <h3 id={autosaveHeadingId} className={workspaceSubheadingClass}>
                            {autosaves?.campaignName
                                ? t("autosaves.recentAutosavesCampaign", { campaign: autosaves.campaignName })
                                : t("autosaves.recentAutosaves")}
                        </h3>
                        {autosaveLoadError && (
                            <p role="status" className={workspaceNoticeClass}>
                                {autosaveLoadError}
                            </p>
                        )}
                        {(currentAutosave !== null || earlierAutosaves.length > 0) && (
                            <ul className={workspaceListClass} aria-label={t("autosaves.recentAutosaves")}>
                                {currentAutosave !== null && (
                                    <li className="px-4 py-3">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p className="text-sm font-medium text-foreground">
                                                {t("autosaves.currentSave")}
                                            </p>
                                            <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-200">
                                                {t("autosaves.inUse")}
                                            </span>
                                        </div>
                                        {renderAutosaveDetails(currentAutosave)}
                                    </li>
                                )}
                                {earlierAutosaves.map(renderEarlierAutosave)}
                            </ul>
                        )}
                        {autosaves && earlierAutosaves.length === 0 && (
                            <div className={workspaceEmptyClass}>
                                {t("autosaves.noEarlierAutosavesYet")}
                            </div>
                        )}
                        {canManage && earlierAutosaves.length > 0 && !serverIsStopped && (
                            <p className="text-xs text-foreground-muted">{autosaveStopHint}</p>
                        )}
                    </section>
                )}

                {!loadError && <section aria-labelledby={backupListHeadingId} className="space-y-3">
                    <h3 id={backupListHeadingId} className={workspaceSubheadingClass}>{t("backups.retainedSaveBackups")}</h3>
                    {backups.length === 0 ? (
                        <div className={workspaceEmptyClass}>
                            {t("backups.noRetainedBackupsAreAvailableYet")}</div>
                    ) : (
                        <>
                            {currentBackups.length > 0 && (
                                <ul className={workspaceListClass} aria-label={t("backups.retainedSaveBackups")}>
                                    {currentBackups.map(renderBackup)}
                                </ul>
                            )}
                            {expiredBackups.length > 0 && (
                                <div>
                                    <button
                                        type="button"
                                        aria-expanded={showExpired}
                                        aria-controls={expiredListId}
                                        onClick={() => setShowExpired(!showExpired)}
                                        className="inline-flex min-h-10 items-center gap-2 text-sm text-foreground-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold"
                                    >
                                        <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${showExpired ? "rotate-180" : ""}`} />
                                        {showExpired
                                            ? t("backups.hideExpiredBackups")
                                            : t("backups.showCountExpiredBackups", { count: expiredBackups.length })}
                                    </button>
                                    <ul id={expiredListId} hidden={!showExpired} className={`mt-2 ${workspaceListClass}`} aria-label={t("backups.expiredBackups")}>
                                        {showExpired && expiredBackups.map(renderBackup)}
                                    </ul>
                                </div>
                            )}
                        </>
                    )}
                </section>}
            </div>
        </WorkspaceCard>
    );
}

type EarlierAutosave = MyServerSaveGenerationSummary & { generation: MyServerRestorableSaveGeneration };

// Narrows an autosave to one that can replace the current save.
function isEarlierAutosave(item: MyServerSaveGenerationSummary): item is EarlierAutosave {
    return item.generation !== "current";
}

// Describes how long ago an autosave was written, in the selected locale's own wording.
function formatRelativeTime(value: string, now: number, locale: string) {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    // Clock skew can place a fresh save slightly ahead of the viewer; it still reads as "now".
    const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1_000));
    if (seconds < 60) return format.format(0, "second");
    if (seconds < 3_600) return format.format(-Math.floor(seconds / 60), "minute");
    if (seconds < 86_400) return format.format(-Math.floor(seconds / 3_600), "hour");
    return format.format(-Math.floor(seconds / 86_400), "day");
}

// Presents durable backup progress without translating external job output.
function BackupJobStatus({ job, gameObservedRunning }: { job: MyServerBackupJob; gameObservedRunning: boolean }) {
    const { t } = useTranslations("managed-server");
    const active = ACTIVE_BACKUP_JOB_STATES.has(job.state);
    const failed = job.state === "failed" || job.state === "cancelled";
    // Backup status has no start timestamp. The progress alone avoids attributing a stop to the job.
    let message: string;
    if (job.action === "backup" && job.state === "queued") {
        message = gameObservedRunning ? t("backups.queuedWhileRunning") : t("backups.queued");
    } else if (active) {
        message = formatProgress(job, t);
    } else if (job.state === "succeeded") {
        message = job.action === "backup" ? t("backups.backupCompleted") : t("backups.saveRestoreCompleted");
    } else {
        message = job.action === "backup" ? t("backups.theBackupDidNotComplete") : t("backups.theSaveRestoreDidNotComplete");
    }
    return (
        <div
            role={failed ? "alert" : "status"}
            className={`flex items-start gap-2 rounded-md border px-3 py-2 text-sm ${failed ? "border-crimson/50 bg-crimson/10 text-red-200" : "border-gold/30 bg-gold/[0.06] text-foreground"}`}
        >
            {active && <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin text-gold" />}
            <span>{message}</span>
        </div>
    );
}

// Renders a localized backup state with its existing severity styling.
function BackupState({ state }: { state: string }) {
    const { t } = useTranslations("managed-server");
    const positive = state === "available" || state === "restored";
    const negative = state === "failed" || state === "expired";
    return (
        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
            positive
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                : negative
                    ? "border-red-400/25 bg-red-500/10 text-red-200"
                    : "border-gold/25 bg-gold/[0.07] text-gold"
        }`}>
            {formatBackupType(state, t)}
        </span>
    );
}

// Adds localized retry context to unchanged external progress.
function formatProgress(job: MyServerBackupJob, t: Translator["t"]) {
    if (job.state === "retry-wait") return t("backups.waitingToRetrySafelyProgress", { progress: job.progress });
    return job.progress;
}

// Localizes known backup labels and preserves unknown external codes.
function formatBackupType(value: string, t: Translator["t"]) {
    const known = new Set(["manual", "daily", "weekly", "automatic", "scheduled", "safety", "pre-update", "pre-import", "pre-restore", "manual-deletion", "role-removal", "final-deletion", "available", "restored", "failed", "expired", "queued", "restoring"]);
    if (known.has(value)) return t(`backupType.${value}`);
    return value.split(/[._-]/u).filter(Boolean).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

// Formats retained backup size using the selected locale.
function formatByteCount(value: number, number: Translator["number"], t: Translator["t"]) {
    if (value < 1_024) return t("bytes.b", { value: number(value) });
    if (value < 1_048_576) return t("bytes.kb", { value: number(value / 1_024, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
    if (value < 1_073_741_824) return t("bytes.mb", { value: number(value / 1_048_576, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
    return t("bytes.gb", { value: number(value / 1_073_741_824, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
}
