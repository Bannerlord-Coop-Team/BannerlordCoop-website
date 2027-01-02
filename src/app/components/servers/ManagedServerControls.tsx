"use client";

import { DiscordSupportText } from "@/app/components/ui/DiscordSupportLink";
import { isColdSleeping } from "@/app/lib/hosting/cold-sleep";

import { useTranslations } from "@/app/lib/localization/client";

import {
    useManagedConsoleSignals,
    useManagedServerPolling,
    useManagedServerSaves,
    useManagedServerStatusSlot,
    type ManagedConsoleSignal,
} from "@/app/components/servers/ManagedServerPollingProvider";
import { cancelManagedServerStart, operateManagedServer, readManagedServerStartStatus, setManagedServerPassword } from "@/app/servers/managed-server-actions";
import { hasUpdateStatus, ServerUpdateProgressStatus } from "./ServerUpdateProgress";
import { useServerUpdateProgress } from "./use-server-update-progress";
import { readServerBuildStatus } from "@/app/servers/server-build-actions";
import { useRouter } from "next/navigation";
import type { ManagedStartStatus } from "@/app/lib/hosting/my-servers-server";
import type { OwnerRuntimeInsight } from "@/app/lib/hosting/owner-runtime-insight";
import { modLoadFailureMessage } from "./server-mods-messages";
import { isWarSailsFailureCode, warSailsFailureMessage } from "@/app/lib/hosting/war-sails";
import { Check, Download, KeyRound, LoaderCircle, Play, RotateCw, Square } from "lucide-react";
import { filePrimaryButtonClass } from "./server-file-styles";
import { clearPrivateViews } from "@/app/lib/auth/private-views";
import { CurrentGamePassword, ServerAccessPanel } from "./ServerAccessPanel";
import { WorkspaceCard } from "./server-workspace-ui";
import { fileButtonClass } from "./server-file-styles";
import { useEffect, useEffectEvent, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isMoveInProgress } from "@/app/lib/hosting/server-move";
import { DisabledControlHint } from "./DisabledControlHint";
import { useMaintenanceUpdateSlot } from "./ManagedServerMaintenance";
import { useManagedServerMove } from "./managed-server-move-context";
import { useRevealServerAddress, useServerWorkspaceSectionShown } from "./ServerManagementWorkspace";
import { segmentedButtonClass, segmentedGroupClass, toolbarButtonClass } from "./segmented-controls";

const TRANSITIONAL_STATES = new Set([
    "provisioning",
    "configuring",
    "starting",
    "stopping",
    "maintenance",
    "updating",
    "deleting",
]);

/** Lifecycle states with dictionary labels; others keep their title-cased external value. */
const LABELLED_STATES = new Set(["running", "stopped", "starting", "stopping", "failed", "degraded", "unknown", "provisioning", "configuring", "maintenance", "updating", "deletion-pending", "deleting", "deleted", "suspended", "awaiting-save", "ready", "offline", "online"]);

/** Restart progress gives way to plain guidance if the game has not reported ready by then. */
const RESTART_WATCH_MILLISECONDS = 5 * 60_000;
/** An unconfirmed request is checked for at least this long before the observed state is reported. */
const VERIFY_WINDOW_MILLISECONDS = 20_000;

type StartProgressStatus = Pick<ManagedStartStatus, "action" | "state" | "phase" | "progress" | "attemptCount" | "modLoadFailure" | "stoppedRetrying" | "failureCode" | "queue">;

type Operation = "start" | "stop" | "restart-game" | "update-now";

type ManagedServerControlsProps = {
    serverId: string;
    displayName: string;
    accessRole: "owner" | "manager" | "support" | "admin";
    operationState: string;
    observedGameState: string;
    expectedUpdatedAt: string;
    runtimeInsight?: OwnerRuntimeInsight;
    runtimeInsightUnavailable?: boolean;
    subscriptionHold?: { reason: "subscription-funding-lapsed" } | null;
    releaseChannel?: "stable" | "nightly";
};

const RESTART_STEPS = ["requested", "stopping", "loading", "ready"] as const;

export type RestartStage = (typeof RESTART_STEPS)[number] | "failed";

/** Restart evidence gathered from live console phases. */
export type RestartProgress = {
    stage: RestartStage;
    /** Streams numbered at or above this boundary carry the restarted run. */
    boundary: number;
    /** A stream that showed the restarted run booting or loading. */
    resumedConnection: number | null;
    accepted: boolean;
    consoleLost: boolean;
    detail?: string;
};

/** Begins tracking before the request is sent, so the old run's shutdown is not missed. */
export function beginRestartProgress(): RestartProgress {
    return { stage: "requested", boundary: Number.POSITIVE_INFINITY, resumedConnection: null, accepted: false, consoleLost: false };
}

/** Reports whether restart progress has reached a final step. */
function restartSettled(progress: RestartProgress) {
    return progress.stage === "ready" || progress.stage === "failed";
}

/** Moves to at least the given step without ever moving backwards. */
function atLeast(progress: RestartProgress, stage: "stopping" | "loading"): RestartProgress {
    const current = RESTART_STEPS.indexOf(progress.stage as (typeof RESTART_STEPS)[number]);
    return current >= RESTART_STEPS.indexOf(stage) ? progress : { ...progress, stage };
}

/** Records an accepted Restart: streams opened after this point carry the restarted game. */
export function acceptRestartProgress(progress: RestartProgress, latestConnection: number): RestartProgress {
    if (restartSettled(progress)) return progress;
    return { ...atLeast(progress, "stopping"), boundary: Math.min(progress.boundary, latestConnection + 1), accepted: true };
}

/** Advances only on evidence from the restarted run, never on replayed output from the run being stopped. */
export function advanceRestartProgress(progress: RestartProgress, signal: ManagedConsoleSignal): RestartProgress {
    if (restartSettled(progress)) return progress;
    if (signal.type === "unavailable") return progress.consoleLost ? progress : { ...progress, consoleLost: true };
    if (signal.type === "closed") {
        if (!signal.runEnded) return progress;
        return { ...atLeast(progress, "stopping"), boundary: Math.min(progress.boundary, signal.connection + 1) };
    }
    if (signal.type !== "phase") return progress;
    if (signal.phase === "stopping") return atLeast(progress, "stopping");
    const restarted = signal.connection >= progress.boundary || signal.connection === progress.resumedConnection;
    if (!restarted) {
        // Runner streams follow only new output (podman logs --tail=0) and survive the container restart,
        // so once Restart is pressed a booting or loading game is the restarted run on whichever stream reports it.
        if (signal.phase !== "boot" && signal.phase !== "loading") return progress;
        return { ...atLeast(progress, "loading"), resumedConnection: signal.connection };
    }
    if (signal.phase === "fatal") return { ...progress, stage: "failed", ...(signal.detail ? { detail: signal.detail } : {}) };
    if (signal.phase === "serving") return { ...progress, stage: "ready" };
    return atLeast(progress, "loading");
}

/** Provides confirmed lifecycle operations without mixing in server configuration. */
export function ManagedServerControls({
    serverId,
    displayName,
    accessRole,
    operationState,
    observedGameState,
    expectedUpdatedAt,
    runtimeInsight,
    runtimeInsightUnavailable = false,
    subscriptionHold,
    releaseChannel,
}: ManagedServerControlsProps) {
    const { t } = useTranslations("managed-server");
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const [pendingOperation, setPendingOperation] = useState<Operation | null>(null);
    const [message, setMessage] = useState("");
    const [lastOperation, setLastOperation] = useState<Operation | null>(null);
    const [startRevision, setStartRevision] = useState(expectedUpdatedAt);
    const [startJobId, setStartJobId] = useState<string | null>(() => ["owner", "manager"].includes(accessRole) && runtimeInsight?.start && ["queued", "running", "retry-wait"].includes(runtimeInsight.start.state) ? runtimeInsight.start.jobId : null);
    const [startStatus, setStartStatus] = useState<StartProgressStatus | null>(null);
    const cancelledStart = useRef<string | null>(null);
    const startPollVersion = useRef(0);
    // The Start job whose finish already refreshed the page.
    const refreshedStartJob = useRef<string | null>(null);
    const [cancellingStart, setCancellingStart] = useState(false);
    const [locallyRequested, setLocallyRequested] = useState(false);
    const receiptId = runtimeInsight?.start?.jobId ?? null;
    const [startProgressIdentity, setStartProgressIdentity] = useState(receiptId ?? "initial");
    const localStartSequence = useRef(0);
    const seenReceipt = useRef(receiptId);
    const [progressPaused, setProgressPaused] = useState(false);
    const [pollRun, setPollRun] = useState(0);
    const [stopRevision, setStopRevision] = useState<string | null>(null);
    const [restartRevision, setRestartRevision] = useState<string | null>(null);
    const [restartWindowOpen, setRestartWindowOpen] = useState(false);
    const [restart, setRestart] = useState<RestartProgress | null>(null);
    const [verifyRevision, setVerifyRevision] = useState<string | null>(null);
    const [verifyWindowOpen, setVerifyWindowOpen] = useState(false);
    const restartRef = useRef<RestartProgress | null>(null);
    const timers = useRef<{ restart?: ReturnType<typeof setTimeout>; restartWindow?: ReturnType<typeof setTimeout>; verify?: ReturnType<typeof setTimeout> }>({});
    const { session: pollingSession, timedOutSession, beginPolling, endPolling } = useManagedServerPolling();
    const consoleSignals = useManagedConsoleSignals();
    const statusSlot = useManagedServerStatusSlot();
    const updateSlot = useMaintenanceUpdateSlot();
    // Stopping or restarting mid-save would cut the owner's save short, so both wait for it.
    const saving = useManagedServerSaves()?.isSaving(serverId) ?? false;
    // A move to another machine owns the server until it finishes; an announced one leaves the controls usable.
    const moving = isMoveInProgress(useManagedServerMove());
    const canOperate = accessRole === "owner" || accessRole === "manager";
    const { job: updateJob, error: updateError, busy: updateBusy, followJob } = useServerUpdateProgress(
        serverId, canOperate, expectedUpdatedAt, readServerBuildStatus, () => router.refresh());
    const displayedState = startStatus?.state === "succeeded" && expectedUpdatedAt === startRevision ? "running" : operationState;
    const stateIsTransitional = TRANSITIONAL_STATES.has(displayedState);
    const trackingStop = stopRevision !== null;
    const trackingRestart = restart !== null && !restartSettled(restart);
    const stopCheckPaused = trackingStop && timedOutSession?.serverId === serverId
        && timedOutSession.statusSource === "server" && timedOutSession.initialUpdatedAt === stopRevision;
    const verifyTimedOut = verifyRevision !== null && timedOutSession?.serverId === serverId
        && timedOutSession.statusSource === "server" && timedOutSession.initialUpdatedAt === verifyRevision;

    useEffect(() => {
        if (receiptId === null || receiptId === seenReceipt.current || isPending || trackingStop || trackingRestart || verifyRevision !== null) return;
        if (receiptId === startJobId) { seenReceipt.current = receiptId; return; }
        if (locallyRequested && startStatus?.state === "succeeded" && runtimeInsight?.start?.state === "succeeded") {
            seenReceipt.current = receiptId;
            return;
        }
        const timeout = setTimeout(() => {
            seenReceipt.current = receiptId;
            if (!locallyRequested) setStartProgressIdentity(receiptId);
            setStartStatus(null);
            setProgressPaused(false);
            setLocallyRequested(false);
            setStartJobId(canOperate && runtimeInsight?.start && ["queued", "running", "retry-wait"].includes(runtimeInsight.start.state) ? receiptId : null);
        }, 0);
        return () => clearTimeout(timeout);
    }, [receiptId, isPending, trackingStop, trackingRestart, verifyRevision, startJobId, runtimeInsight?.start, canOperate, locallyRequested, startStatus?.state]);

    useEffect(() => {
        if (!runtimeInsight || runtimeInsight.start !== null
            || expectedUpdatedAt <= startRevision
            || isPending || trackingStop || trackingRestart || verifyRevision !== null) return;
        const clearedFailure = ["failed", "cancelled"].includes(startStatus?.state ?? "") && runtimeInsight.failureCode === null;
        const supersededSuccess = startStatus?.state === "succeeded" && (observedGameState !== "running" || runtimeInsight.failureCode !== null);
        if (!clearedFailure && !supersededSuccess) return;
        const timeout = setTimeout(() => { setStartStatus(null); setStartJobId(null); setLocallyRequested(false); }, 0);
        return () => clearTimeout(timeout);
    }, [runtimeInsight, observedGameState, expectedUpdatedAt, startRevision, startStatus?.state, isPending, trackingStop, trackingRestart, verifyRevision]);

    useEffect(() => {
        const scheduled = timers.current;
        return () => {
            clearTimeout(scheduled.restart);
            clearTimeout(scheduled.restartWindow);
            clearTimeout(scheduled.verify);
        };
    }, []);

    useEffect(() => {
        if (stopRevision === null || isPending) return;
        // A crash cooldown outlives Stop; other readiness gates keep the bounded refresh session.
        const driftedStopped = operationState === "drifted" && runtimeInsight?.desiredState === "stopped";
        if ((operationState !== "stopped" && !driftedStopped) || observedGameState !== "stopped" || expectedUpdatedAt <= stopRevision) return;
        const timeout = setTimeout(() => {
            if (runtimeInsight?.crashLoopDetected !== true
                && (driftedStopped || (runtimeInsight && !runtimeInsight.allowedActions.includes("start")))) {
                setMessage(t("controls.stoppedAwaitingServerCheck"));
                return;
            }
            setMessage(t(driftedStopped ? "controls.stoppedAwaitingServerCheck" : "controls.serverStopped"));
            setStopRevision(null);
            endPolling(serverId);
        }, 0);
        return () => clearTimeout(timeout);
    }, [serverId, stopRevision, operationState, observedGameState, expectedUpdatedAt, runtimeInsight, isPending, endPolling, t, runtimeInsight?.desiredState, subscriptionHold]);

    useEffect(() => {
        const current = restartRef.current;
        if (restartRevision === null || restartWindowOpen || current === null || !current.accepted || restartSettled(current)
            || expectedUpdatedAt <= restartRevision) return;
        // The control plane can report a crashed or stopped run before the console does; report it rather than wait.
        if (!["failed", "stopped"].includes(operationState) && observedGameState !== "failed") return;
        const timeout = setTimeout(() => {
            clearTimeout(timers.current.restart);
            updateRestart(null);
            setMessage(t("controls.statusCheckedCurrentStateState", { state: stateLabel(operationState, t, subscriptionHold ? undefined : runtimeInsight?.desiredState) }));
            setRestartRevision(null);
            endPolling(serverId);
        }, 0);
        return () => clearTimeout(timeout);
    }, [serverId, restart, restartRevision, restartWindowOpen, operationState, observedGameState, expectedUpdatedAt, endPolling, t, runtimeInsight?.desiredState, subscriptionHold]);

    useEffect(() => {
        if (verifyRevision === null || isPending) return;
        // Settle on a newer settled observation, or on the current one once the short check window has passed.
        const observed = expectedUpdatedAt > verifyRevision;
        if (!verifyTimedOut && ((!observed && verifyWindowOpen) || TRANSITIONAL_STATES.has(operationState))) return;
        const timeout = setTimeout(() => {
            setMessage(t("controls.statusCheckedCurrentStateState", { state: stateLabel(operationState, t, subscriptionHold ? undefined : runtimeInsight?.desiredState) }));
            setVerifyRevision(null);
            endPolling(serverId);
        }, 0);
        return () => clearTimeout(timeout);
    }, [serverId, verifyRevision, verifyWindowOpen, verifyTimedOut, operationState, expectedUpdatedAt, isPending, endPolling, t, runtimeInsight?.desiredState, subscriptionHold]);

    // Reads the current translator inside polls, so a refreshed dictionary never restarts them.
    const translateInPoll = useEffectEvent((...args: Parameters<typeof t>) => t(...args));

    useEffect(() => {
        if (!canOperate || startJobId === null) return;
        // This finished job already refreshed the page; a re-run must not read or refresh it again.
        if (refreshedStartJob.current === startJobId) return;
        const jobId = startJobId;
        let cancelled = false;
        const version = ++startPollVersion.current;
        let timeout: ReturnType<typeof setTimeout>;
        const deadline = Date.now() + 15 * 60_000;
        // Refreshes existing operation progress and reports localized connection feedback.
        async function poll() {
            try {
                const result = await readManagedServerStartStatus(serverId, jobId);
                if (cancelled || version !== startPollVersion.current) return;
                if (result.ok) {
                    setStartStatus(result.status);
                    setMessage("");
                    if (["succeeded", "failed", "cancelled"].includes(result.status.state)) {
                        refreshedStartJob.current = jobId;
                        router.refresh();
                        return;
                    }
                } else {
                    setMessage(result.message);
                    if (!result.retryable) { setProgressPaused(true); return; }
                }
            } catch {
                if (cancelled || version !== startPollVersion.current) return;
                setMessage(translateInPoll("controls.reconnectingToServerProgressYourStartRequestIsStillBeing"));
            }
            if (Date.now() >= deadline) {
                setProgressPaused(true);
                return;
            }
            timeout = setTimeout(poll, 2_000);
        }
        void poll();
        return () => { cancelled = true; clearTimeout(timeout); };
    }, [serverId, startJobId, pollRun, router, canOperate]);

    /** Keeps the restart ref and rendered progress in step. */
    function updateRestart(next: RestartProgress | null) {
        restartRef.current = next;
        setRestart(next);
    }

    /** Stops following a restart that cannot be confirmed live, without blocking the controls. */
    function settleRestartWithGuidance() {
        clearTimeout(timers.current.restart);
        updateRestart(null);
        setMessage(t("controls.restartingPlayersCanRejoinOnceTheCampaignFinishesLoadingUsually"));
        endPolling(serverId);
    }

    // Applies live console phases to the restart being followed.
    const followConsoleSignal = useEffectEvent((signal: ManagedConsoleSignal) => {
        const current = restartRef.current;
        if (signal.serverId !== serverId || current === null || restartSettled(current)) return;
        const next = advanceRestartProgress(current, signal);
        if (next === current) return;
        if (next.consoleLost && next.accepted) {
            settleRestartWithGuidance();
            return;
        }
        updateRestart(next);
        if (restartSettled(next)) {
            clearTimeout(timers.current.restart);
            endPolling(serverId);
            router.refresh();
        }
    });

    useEffect(() => {
        if (!trackingRestart || consoleSignals === null) return;
        return consoleSignals.subscribe((signal) => followConsoleSignal(signal));
    }, [consoleSignals, trackingRestart]);

    const trackingStart = startJobId !== null && !["succeeded", "failed", "cancelled"].includes(startStatus?.state ?? "");
    const showInsightDetails = pendingOperation === null && !trackingStart && !trackingStop && !trackingRestart;
    const modLoadFailed = !!runtimeInsight?.modLoadFailure && ["stopped", "failed"].includes(observedGameState);
    // Rendered only when it has something to say, so it never leaves an empty block in the status row.
    const hasInsight = !!runtimeInsight && (!!runtimeInsight.failureCode
        || (showInsightDetails && (modLoadFailed || !!runtimeInsight.failureMessage || !!runtimeInsight.recommendation)));
    const insightPanel = runtimeInsight && hasInsight && <div className="min-w-0 max-w-xl space-y-2 text-sm leading-6 text-foreground-muted [overflow-wrap:anywhere]">
        {showInsightDetails && (runtimeInsight.modLoadFailure && ["stopped", "failed"].includes(observedGameState)
            ? <p className="text-red-200"><DiscordSupportText message={modLoadFailureMessage(runtimeInsight.modLoadFailure, t)} label={t("support.discord")} /></p>
            : isWarSailsFailureCode(runtimeInsight.failureCode) ? <p className="text-red-200">{warSailsFailureMessage(runtimeInsight.failureCode, t)}</p>
            : <>{runtimeInsight.failureMessage && <p className="text-red-200"><DiscordSupportText message={runtimeInsight.failureMessage} /></p>}
                {runtimeInsight.recommendation && <p><DiscordSupportText message={runtimeInsight.recommendation} /></p>}</>)}
        {runtimeInsight.failureCode && <button type="button" className="min-h-10 rounded-md border border-gold/40 px-3 text-gold focus-visible:outline-2 focus-visible:outline-gold" onClick={() => startTransition(() => router.refresh())} disabled={isPending}>{t("controls.checkNow")}</button>}
    </div>;

    if (!canOperate) {
        return (
            <div>{insightPanel}<span className="font-label text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-foreground-dim">
                {t("controls.readOnlyAccess")}</span></div>
        );
    }

    // A successful restart command leaves console readiness as background progress,
    // so a missed console phase cannot prevent the owner from stopping or restarting.
    const watchingAcceptedRestart = trackingRestart && restart.accepted;
    const restartPolling = watchingAcceptedRestart && pollingSession?.serverId === serverId
        && pollingSession.statusSource === "server" && pollingSession.initialUpdatedAt === restartRevision;
    const busy = isPending || updateBusy || trackingStart || (trackingStop && !stopCheckPaused)
        || (trackingRestart && !watchingAcceptedRestart) || stateIsTransitional || (pollingSession !== null && !restartPolling) || moving;
    const confirmedLocalStart = startStatus?.state === "succeeded" && expectedUpdatedAt === startRevision;
    // The cancelled receipt may remain in this render until the refreshed server summary arrives.
    const cancelledReceipt = cancelledStart.current !== null && cancelledStart.current === receiptId && runtimeInsight?.start?.state === "queued";
    const allowed = runtimeInsightUnavailable ? [] : confirmedLocalStart ? ["stop", "restart-game"] : cancelledReceipt ? undefined : runtimeInsight?.allowedActions;
    const canStart = allowed ? allowed.includes("start") : ["stopped", "failed", "degraded"].includes(operationState) && ["stopped", "failed", "awaiting-save"].includes(observedGameState);
    const canStop = allowed ? allowed.includes("stop") : ["running", "starting", "failed", "degraded"].includes(operationState) && ["running", "starting", "stopping"].includes(observedGameState);
    const canRestart = allowed ? allowed.includes("restart-game") : ["running", "degraded"].includes(operationState) && observedGameState === "running";
    const operationLabels: Record<Operation, string> = {
        start: t("controls.start"),
        stop: t("controls.stop"),
        "restart-game": t("controls.restart"),
        "update-now": t("controls.updateNow"),
    };

    function cancelQueuedStart() {
        const jobId = startJobId;
        const queue = startStatus?.queue;
        if (jobId === null || !queue?.canCancel || isPending) return;
        setCancellingStart(true);
        startTransition(async () => {
            try {
                const result = await cancelManagedServerStart({ serverId, jobId, expectedUpdatedAt: queue.updatedAt });
                if (result.ok) {
                    // Invalidate a concurrent read before publishing cancellation locally.
                    ++startPollVersion.current;
                    cancelledStart.current = jobId;
                    seenReceipt.current = jobId;
                    setLocallyRequested(true);
                    setStartJobId(null);
                    setStartStatus(current => current && { ...current, state: "cancelled", phase: "cancelled",
                        progress: t("controls.startCancelled"), stoppedRetrying: true,
                        queue: { ...queue, canCancel: false, waitingReason: null } });
                    setProgressPaused(false);
                    endPolling(serverId);
                } else {
                    setMessage(result.message);
                    setPollRun(current => current + 1);
                }
                router.refresh();
            } catch {
                setMessage(t("controls.startCancellationUnconfirmed"));
                setPollRun(current => current + 1);
                router.refresh();
            } finally { setCancellingStart(false); }
        });
    }

    /** Follows an accepted Restart through live console phases, or explains the wait when they are unavailable. */
    function followRestart() {
        const current = restartRef.current;
        if (current === null || restartSettled(current)) return;
        if (consoleSignals === null || !consoleSignals.isAttached(serverId) || current.consoleLost) {
            settleRestartWithGuidance();
            router.refresh();
            return;
        }
        updateRestart(acceptRestartProgress(current, consoleSignals.latestConnection(serverId)));
        setRestartWindowOpen(true);
        clearTimeout(timers.current.restartWindow);
        timers.current.restartWindow = setTimeout(() => setRestartWindowOpen(false), VERIFY_WINDOW_MILLISECONDS);
        setMessage("");
        beginPolling(serverId, expectedUpdatedAt);
        clearTimeout(timers.current.restart);
        timers.current.restart = setTimeout(settleRestartWithGuidance, RESTART_WATCH_MILLISECONDS);
    }

    /** Follows a Stop until a newer observation confirms it. */
    function trackStop() {
        setStopRevision(expectedUpdatedAt);
        beginPolling(serverId, expectedUpdatedAt);
    }

    /** Follows server status after an unconfirmed request until it settles, without resending anything. */
    function verifyStatus() {
        setVerifyRevision(expectedUpdatedAt);
        setVerifyWindowOpen(true);
        clearTimeout(timers.current.verify);
        timers.current.verify = setTimeout(() => setVerifyWindowOpen(false), VERIFY_WINDOW_MILLISECONDS);
        beginPolling(serverId, expectedUpdatedAt);
    }

    /** Confirms disruptive operations and reports the existing action result. */
    function requestOperation(operation: Operation) {
        if (busy || (saving && (operation === "stop" || operation === "restart-game"))) return;
        if (operation === "stop" && !window.confirm(
            t("controls.stopDisplaynameEveryoneConnectedWillBeDisconnectedTheServerSaves", { displayName: displayName }),
        )) return;
        if (operation === "restart-game" && !window.confirm(
            t("controls.restartDisplaynameEveryoneConnectedWillBeDisconnectedWhileItRestarts", { displayName: displayName }),
        )) return;
        if (operation === "update-now" && !window.confirm(
            t("controls.updateDisplaynameNowABackupWillBeTakenFirstIf", { displayName: displayName }),
        )) return;

        setLastOperation(operation);
        setMessage(operation === "start" ? t("controls.sendingYourStartRequest")
            : operation === "stop" ? t("controls.sendingYourStopRequest")
                : operation === "update-now" ? t("controls.sendingYourUpdateRequest") : "");
        setStartRevision(expectedUpdatedAt);
        setLocallyRequested(operation === "start");
        if (operation === "start") setStartProgressIdentity(`local-${++localStartSequence.current}`);
        setStartJobId(null);
        setStartStatus(null);
        setProgressPaused(false);
        setVerifyRevision(null);
        setStopRevision(null);
        clearTimeout(timers.current.restart);
        updateRestart(operation === "restart-game" ? beginRestartProgress() : null);
        setRestartRevision(operation === "restart-game" ? expectedUpdatedAt : null);
        setPendingOperation(operation);
        startTransition(async () => {
            try {
                const result = await operateManagedServer({
                    serverId,
                    action: operation,
                    ...(operation === "update-now" ? { expectedUpdatedAt, ...(releaseChannel ? { expectedReleaseChannel: releaseChannel } : {}) } : {}),
                });
                if (operation === "restart-game" && result.ok) {
                    if (result.operationId) {
                        // Follow the durable Restart receipt. Console activity can still belong to the previous game.
                        updateRestart(null);
                        setRestartRevision(null);
                        setStartJobId(result.operationId);
                        setStartStatus({ action: operation, state: "queued", phase: "queued", progress: result.message });
                        return;
                    }
                    followRestart();
                    return;
                }
                if (operation === "restart-game") updateRestart(null);
                setMessage(result.message);
                if (result.refresh) router.refresh();
                if (operation === "stop" && result.checkStatus) {
                    trackStop();
                } else if (result.checkStatus) {
                    verifyStatus();
                }
                if (operation === "start" && result.ok) {
                    if (result.operationId) setStartJobId(result.operationId);
                    else setStartStatus({ state: "succeeded", phase: "ready", progress: result.message });
                }
                if (operation === "update-now" && result.ok && result.updateJobId) {
                    setMessage("");
                    followJob(result.updateJobId);
                }
            } catch {
                if (operation === "restart-game") updateRestart(null);
                if (operation === "stop") {
                    setMessage(t("controls.checkingWhetherYourServerHasStopped"));
                    trackStop();
                } else {
                    setMessage(t("controls.weCouldnTConfirmThatYourOperationRequestWentThrough", { operation: operationLabels[operation] }));
                    verifyStatus();
                }
            } finally {
                setPendingOperation(null);
            }
        });
    }

    const serverReceipt = !locallyRequested && !isPending && !trackingStop && !trackingRestart && verifyRevision === null
        && runtimeInsight?.start?.state !== "succeeded"
        && (startJobId === null || startJobId === receiptId) ? runtimeInsight?.start ?? null : null;
    const displayedStartStatus = startStatus ?? serverReceipt;
    const followingRestart = trackingStart && displayedStartStatus?.action === "restart-game";
    const showStart = pendingOperation === "start" || startJobId !== null || displayedStartStatus !== null;
    // With a Maintenance card, Update now reports beside its own button instead of in the console.
    const updateMessageInSlot = updateSlot !== undefined && lastOperation === "update-now" && updateJob === null;
    const statusArea = showStart || hasUpdateStatus(updateJob, updateError) || restart !== null || progressPaused || stopCheckPaused || (message && !updateMessageInSlot && updateJob === null) ? (
        <div className="flex w-full flex-col items-start gap-2">
            {showStart && <StartProgress key={`${serverId}:${startProgressIdentity}`} status={displayedStartStatus} paused={progressPaused} />}
            {startJobId !== null && startStatus?.queue?.canCancel && <button type="button"
                className="min-h-10 rounded-md border border-gold/40 px-3 text-sm text-gold focus-visible:outline-2 focus-visible:outline-gold"
                disabled={isPending || moving} onClick={cancelQueuedStart}>
                {t(cancellingStart ? "controls.cancellingStart" : "controls.cancelStart")}
            </button>}
            <ServerUpdateProgressStatus job={updateJob} error={updateError} />
            {restart !== null && <RestartProgressCard progress={restart} />}
            {progressPaused && <div className="max-w-xl text-sm leading-6 text-foreground-muted">
                <p>{t("controls.automaticProgressUpdatesArePausedReadinessHasNotBeenConfirmed")}</p>
                <button type="button" className="mt-2 min-h-10 rounded-md border border-gold/40 px-3 text-gold focus-visible:outline-2 focus-visible:outline-gold"
                    onClick={() => { setProgressPaused(false); setPollRun(current => current + 1); }}>
                    {t("controls.resumeProgressUpdates")}</button>
            </div>}
            {stopCheckPaused && <div className="max-w-xl text-sm leading-6 text-foreground-muted" role="status">
                <p>{t("controls.stoppingIsTakingLongerThanUsualSoAutomaticStatusUpdates")}</p>
                <button type="button" className="mt-2 min-h-10 rounded-md border border-gold/40 px-3 text-gold focus-visible:outline-2 focus-visible:outline-gold"
                    onClick={() => beginPolling(serverId, stopRevision!)}>
                    {t("controls.checkNow")}
                </button>
            </div>}
            {message && !stopCheckPaused && !updateMessageInSlot && (
                <p
                    aria-live="polite"
                    className="max-w-xl text-left text-xs leading-5 text-foreground-muted"
                >
                    <DiscordSupportText message={message} />
                </p>
            )}
        </div>
    ) : null;

    // On the server page, Update now lives in the Settings Maintenance card; notices move below the console bar.
    const updateAction = <ControlButton
        label={t("controls.updateNow")}
        icon={Download}
        disabled={busy || trackingRestart}
        pending={pendingOperation === "update-now"}
        onClick={() => requestOperation("update-now")}
        className={updateSlot ? fileButtonClass : undefined}
    />;
    const updateInSlot = <>
        <DisabledControlHint disabled={moving} message={t("move.controlsUnavailable")}>{updateAction}</DisabledControlHint>
        {updateMessageInSlot && message && <p aria-live="polite" className="text-xs leading-5 text-foreground-muted sm:text-right"><DiscordSupportText message={message} /></p>}
    </>;
    const alreadyStopped = !busy && canStart && operationState === "stopped" && observedGameState === "stopped"
        && <p className="max-w-sm text-xs text-foreground-muted">{t("controls.alreadyStopped")}</p>;
    const noticesInStatusRow = statusSlot !== undefined;
    const notices = <>{insightPanel}{alreadyStopped}{statusArea}</>;

    return (
        <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-start">
            {!noticesInStatusRow && insightPanel}
            <DisabledControlHint disabled={moving} message={t("move.controlsUnavailable")}>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    <div role="group" aria-label={t("controls.serverPower")} className={`${segmentedGroupClass} w-full sm:w-auto`}>
                        <ControlButton
                            segmented
                            label={t("controls.start")}
                            icon={Play}
                            disabled={busy || !canStart}
                            pending={pendingOperation === "start" || (trackingStart && !followingRestart)}
                            onClick={() => requestOperation("start")}
                        />
                        <ControlButton
                            segmented
                            label={t("controls.stop")}
                            icon={Square}
                            disabled={busy || saving || !canStop}
                            pending={pendingOperation === "stop" || (trackingStop && !stopCheckPaused)}
                            onClick={() => requestOperation("stop")}
                        />
                        <ControlButton
                            segmented
                            label={t("controls.restart")}
                            icon={RotateCw}
                            disabled={busy || saving || !canRestart}
                            pending={pendingOperation === "restart-game" || followingRestart}
                            onClick={() => requestOperation("restart-game")}
                        />
                    </div>
                    {updateSlot === undefined && updateAction}
                </div>
            </DisabledControlHint>
            {updateSlot && createPortal(updateInSlot, updateSlot)}
            {noticesInStatusRow ? statusSlot && createPortal(notices, statusSlot) : <>{alreadyStopped}{statusArea}</>}
        </div>
    );
}

// Resolves a lifecycle state label, keeping unknown external values readable.
function stateLabel(state: string, t: (key: string) => string, desiredState?: string) {
    if (isColdSleeping(state, desiredState)) return t("state.sleeping");
    if (LABELLED_STATES.has(state)) return t(`state.${state}`);
    return state.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

// Renders an operation's phases as a checklist with its current step and outcome.
function OperationProgress({ title, labels, current, outcome, footer }: {
    title: string;
    labels: string[];
    current: number;
    outcome: "active" | "succeeded" | "failed" | "paused";
    footer?: ReactNode;
}) {
    const { t } = useTranslations("managed-server");
    return <div className="w-full max-w-xl rounded-lg border border-gold/25 bg-gold/[0.04] p-4" role="status" aria-live="polite">
        <p className="font-medium text-foreground">{title}</p>
        <ol className="mt-3 space-y-2 text-sm">
            {labels.map((label, index) => <li key={index} aria-current={index === current ? "step" : undefined}
                className={`flex items-center gap-2 ${index <= current ? "text-foreground" : "text-foreground-dim"}`}>
                {index < current || (index === current && outcome === "succeeded")
                    ? <Check aria-hidden="true" className="size-4 text-gold" />
                    : index === current && outcome === "active" ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-gold motion-reduce:animate-none" />
                        : <span aria-hidden="true" className="size-4 rounded-full border border-white/20" />}
                <span>{label}<span className="sr-only">{index < current ? t("controls.completed") : index === current ? t("controls.currentPhase") : t("controls.waiting")}</span></span>
            </li>)}
        </ol>
        {footer && <p className="mt-3 text-sm leading-6 text-foreground-muted">{footer}</p>}
    </div>;
}

// Presents localized startup phases while preserving external progress.
function StartProgress({ status, paused }: { status: StartProgressStatus | null; paused: boolean }) {
    const { t } = useTranslations("managed-server");
    const revealAddress = useRevealServerAddress();
    const revealed = useRef(false);
    const phases = ["queued", "preparing", "starting", "verifying", "ready"] as const;
    const labels = [t(status?.action === "restart-game" ? "controls.restartRequested" : "controls.startRequested"), t("controls.prepareServer"), t("controls.launchGameAndLoadCampaign"), t("controls.confirmReadiness"), t("controls.readyToJoin")];
    const failed = status?.state === "failed" || status?.state === "cancelled";
    const restarting = status?.action === "restart-game";
    const outcome = failed ? "failed" : status?.state === "succeeded" ? "succeeded" : paused ? "paused" : "active";
    useEffect(() => {
        if (status?.state === "succeeded" && !revealed.current) {
            revealed.current = true;
            revealAddress();
        }
    }, [revealAddress, status?.state]);
    if (restarting && status.state === "queued") {
        return <p className="max-w-xl text-sm leading-6 text-foreground-muted" role="status">{t("controls.restartQueued")}</p>;
    }
    if (restarting && status.state === "failed" && status.attemptCount === 0 && status.failureCode === "operation_failed") {
        return <p className="max-w-xl text-sm leading-6 text-foreground-muted" role="status">{t("controls.restartDidNotRun")}</p>;
    }
    return <OperationProgress
        title={failed ? status.state === "cancelled" ? t(restarting ? "controls.restartCancelled" : "controls.startCancelled") : t(restarting ? "controls.serverCouldNotRestart" : "controls.serverCouldNotStart")
            : status?.state === "succeeded" ? t("controls.yourServerIsReadyToJoin") : t(restarting ? "controls.restartingYourServer" : "controls.startingYourServer")}
        labels={labels}
        current={status?.state === "retry-wait" || (failed && ["game_crashed_during_load", "mod_load_failed", "war_sails_save_mismatch", "war_sails_unsupported"].includes(status.failureCode ?? "")) ? 2
            : Math.max(0, phases.findIndex(phase => phase === status?.phase))}
        outcome={outcome}
        footer={failed && status.modLoadFailure ? <DiscordSupportText message={modLoadFailureMessage(status.modLoadFailure, t)} label={t("support.discord")} />
            : failed && isWarSailsFailureCode(status.failureCode) ? warSailsFailureMessage(status.failureCode, t)
            : failed ? <DiscordSupportText message={status.progress} />
            : status?.state === "retry-wait" ? t("controls.waitingToRetrySafelyProgress", { progress: status.progress })
                : status?.state === "succeeded" ? <>{status.progress ?? t("controls.yourServerIsReadyToJoin")} <span className="mt-1 block">{t("controls.connectWithIpAddress")}</span></>
                    : status?.queue?.waitingReason ? <>{status.progress}<span className="mt-1 block">{t(`controls.startWaiting.${status.queue.waitingReason}`)}</span></>
                        : status?.progress ?? t("controls.waitingForTheHostingServiceToAcceptYourRequest")}
    />;
}

// Presents restart phases observed in the live console, never claiming readiness before the game reports it.
function RestartProgressCard({ progress }: { progress: RestartProgress }) {
    const { t } = useTranslations("managed-server");
    const labels = [t("controls.restartRequested"), t("controls.stopTheGame"), t("controls.loadCampaign"), t("controls.readyToJoin")];
    const failed = progress.stage === "failed";
    const ready = progress.stage === "ready";
    return <OperationProgress
        title={failed ? t("controls.serverCouldNotRestart") : ready ? t("controls.yourServerIsReadyToJoin") : t("controls.restartingYourServer")}
        labels={labels}
        current={failed ? RESTART_STEPS.indexOf("loading") : RESTART_STEPS.indexOf(progress.stage as (typeof RESTART_STEPS)[number])}
        outcome={failed ? "failed" : ready ? "succeeded" : "active"}
        footer={failed ? <>{t("controls.theGameStoppedWithAnErrorBeforeTheCampaignFinished")}{progress.detail && <span className="mt-1 block break-words font-mono text-xs">{progress.detail}</span>}</>
            : progress.stage === "requested" ? t("controls.sendingYourRestartRequest")
                : ready ? undefined : t("controls.playersCanRejoinOnceTheCampaignFinishesLoading")}
    />;
}

/** Owns the owner-only password form in Settings, preserving confirmation and pending guards. */
export function ManagedServerPassword({ serverId, accessRole, impersonating, operationState, observedGameState, expectedUpdatedAt, serverAccess, serverAccessPending, visibility }: Omit<ManagedServerControlsProps, "displayName" | "observedGameState"> & {
    impersonating?: boolean; serverAccess?: "open" | "password"; serverAccessPending?: boolean; visibility?: "public" | "private"; observedGameState?: string;
}) {
    const { t } = useTranslations("managed-server");
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const [password, setPassword] = useState("");
    const [message, setMessage] = useState("");
    const { session: pollingSession } = useManagedServerPolling();
    const busy = isPending || TRANSITIONAL_STATES.has(operationState) || pollingSession !== null;
    // Settings stays mounted under other tabs. Drop a disclosed value whenever the tab or revision changes.
    const shown = useServerWorkspaceSectionShown("Settings");
    if (accessRole !== "owner" && accessRole !== "admin") return null;
    const current = !impersonating && !isPending && <CurrentGamePassword key={`${serverId}:${expectedUpdatedAt}:${serverAccessPending}:${shown}`} serverId={serverId} />;

    /** Applies a confirmed password change once, clears the draft, and refreshes status when the outcome is unknown. */
    function savePassword(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || !password) return;
        if (operationState === "running" && !window.confirm(t("controls.changeThePasswordAndRestartTheServerAfterWarningPlayers"))) return;
        clearPrivateViews();
        setMessage("");
        startTransition(async () => {
            try {
                const result = await setManagedServerPassword({ serverId, expectedUpdatedAt, password });
                setMessage(result.message);
                if (result.checkStatus || (serverAccess && result.ok)) router.refresh();
            } catch {
                setMessage(t("controls.weCouldnTConfirmThePasswordChangeSoWeRefreshed"));
                router.refresh();
            } finally {
                clearPrivateViews();
                setPassword("");
            }
        });
    }

    const form = <>
        <form onSubmit={savePassword} className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1 text-sm font-medium">{t("controls.newGamePassword")}<input className="mt-2 block min-h-10 w-full rounded-md border border-white/15 bg-background px-3 py-2 text-sm outline-none focus:border-gold focus:ring-1 focus:ring-gold disabled:opacity-40" type="password" autoComplete="new-password" required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} />
            </label>
            <button type="submit" disabled={busy || !password} className={`${filePrimaryButtonClass} shrink-0`}>{isPending ? t("controls.saving") : t("controls.setPassword")}</button>
        </form>
        {message && <p role="status" className="mt-3 text-sm leading-6 text-foreground-muted">{message}</p>}
    </>;
    if (accessRole === "owner" && serverAccess && visibility) {
        return <ServerAccessPanel serverId={serverId} expectedUpdatedAt={expectedUpdatedAt} serverAccess={serverAccess}
            serverAccessPending={serverAccessPending} visibility={visibility} currentPassword={current} busy={busy} running={operationState === "running" || observedGameState === "running"}>{form}</ServerAccessPanel>;
    }
    return <WorkspaceCard headingId="game-password-heading" title={t("controls.gamePassword")} icon={KeyRound}>
        {current}
        {accessRole === "owner" && form}
    </WorkspaceCard>;
}

/** Renders a lifecycle action with consistent target size and pending feedback, as a toolbar button or segment. */
function ControlButton({
    label,
    icon: Icon,
    disabled,
    pending,
    onClick,
    segmented = false,
    className,
}: {
    label: string;
    icon: typeof Play;
    disabled: boolean;
    pending: boolean;
    onClick: () => void;
    segmented?: boolean;
    /** Replaces the toolbar look, so a control can match the card it is placed in. */
    className?: string;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className={className ?? (segmented ? `${segmentedButtonClass} flex-1 sm:flex-none` : toolbarButtonClass)}
        >
            <Icon aria-hidden="true" className={`size-3.5 ${pending ? "animate-pulse" : ""}`} />
            {pending ? `${label}…` : label}
        </button>
    );
}
