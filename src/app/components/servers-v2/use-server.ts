import { useCallback, useEffect, useRef, useState } from "react";
import { type V2Backup, type V2DisplayStatus, type V2ErrorCode, type V2LastOperation, type V2Operation, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { useLive } from "./use-live";

/** How often the page asks for the status itself while its live connection is down. */
const POLL_MILLISECONDS = 15_000;
/** How long an error about a passing condition stays once the API answers normally again. */
const TRANSIENT_ERROR_MILLISECONDS = 10_000;
/** Crashes and results older than this are history rather than news. */
const NEWS_MILLISECONDS = 24 * 60 * 60_000;
const TRANSIENT_CODES: ReadonlySet<V2ErrorCode | null> = new Set<V2ErrorCode>(["UNAVAILABLE", "HOST_UNREACHABLE", "BUSY", "PLACEMENT_CONFLICT", "RATE_LIMITED", "FUNDING_UNKNOWN", "INTERNAL"]);

/** A status about which only its kind is known yet. */
const NO_DETAILS = { active_operation: null, current_step: null, progress_percent: null, exit_code: null, players: null, speed: null } satisfies Partial<V2DisplayStatus>;

export type PowerAction = "start" | "stop" | "restart";
/** The part of the page an action's result appears in. */
export type NoticePlace = "power" | "backups" | "campaigns" | "config" | "settings" | "delete";
type Notice = { place: NoticePlace; error: boolean; text: string; code: V2ErrorCode | null; at: number };

export type ServerState = {
    server: V2ServerView;
    /** Null until the API could tell. */
    status: V2DisplayStatus | null;
    /** Null until loaded. */
    backups: V2Backup[] | null;
    /** Why the last refresh failed; everything else then shows the last known state. */
    problem: V2ErrorCode | null;
    /** The start, stop or restart the API is still carrying out. */
    pending: PowerAction | null;
    notice: Notice | null;
};

/** Whether something that happened at `time` is still news. */
function isNews(time: string): boolean {
    return Date.now() - Date.parse(time) < NEWS_MILLISECONDS;
}

/** The operation that ended most recently, if that is still news. */
export function recentOperation(status: V2DisplayStatus | null): V2LastOperation | null {
    return status?.last_operation && isNews(status.last_operation.finished_at) ? status.last_operation : null;
}

/** When the game last stopped unexpectedly, if that is still news. */
export function recentCrash(server: V2ServerView): string | null {
    const crashedAt = server.crash_notices.at(-1)?.occurred_at;
    return crashedAt !== undefined && isNews(crashedAt) ? crashedAt : null;
}

/** Whether the server itself changed, not only how far its operation is. */
function hasChanged(before: V2DisplayStatus | null, now: V2DisplayStatus): boolean {
    return before?.kind !== now.kind || before.active_operation !== now.active_operation || before.last_operation?.finished_at !== now.last_operation?.finished_at;
}

/** The notice, unless it is an error whose cause is gone: the server changed, or the condition was a passing one. */
function remainingNotice(notice: Notice | null, changed: boolean): Notice | null {
    if (!notice?.error) return notice;
    const passed = TRANSIENT_CODES.has(notice.code) && Date.now() - notice.at > TRANSIENT_ERROR_MILLISECONDS;
    return changed || passed ? null : notice;
}

/** Keeps one server's state current and carries out the viewer's actions on it. */
export function useServer(initial: { server: V2ServerView; status: V2DisplayStatus | null }) {
    const { t } = useTranslations("server-v2");
    const [state, setState] = useState<ServerState>({ ...initial, backups: null, problem: null, pending: null, notice: null });
    const latest = useRef(state);
    /** The status the server view and backups were last loaded for; null when they must be loaded again. */
    const loadedFor = useRef<V2DisplayStatus | null>(null);
    const serverGuid = initial.server.server_guid;

    const apply = useCallback((change: Partial<ServerState>) => {
        latest.current = { ...latest.current, ...change };
        setState(latest.current);
    }, []);

    /** Applies the server's new status; a real change also loads what the status leaves out: the server view and its backups. */
    const follow = useCallback(async (status: V2DisplayStatus) => {
        const before = latest.current;
        apply({ status, problem: null, notice: remainingNotice(before.notice, hasChanged(before.status, status)) });
        if (loadedFor.current !== null && !hasChanged(loadedFor.current, status)) return;

        loadedFor.current = status;
        const [server, loaded] = await Promise.all([requestV2<V2ServerView>(serverGuid, ""), requestV2<V2Backup[]>(serverGuid, "backups")]);
        // Something newer took over meanwhile.
        if (loadedFor.current !== status) return;
        if (!server.ok || !loaded.ok) loadedFor.current = null;
        apply({ ...(server.ok ? { server: server.data } : { problem: server.code }), ...(loaded.ok && { backups: loaded.data }) });
    }, [apply, serverGuid]);

    /** Asks for the status once. */
    const refresh = useCallback(async () => {
        const status = await requestV2<V2DisplayStatus>(serverGuid, "status");
        return status.ok ? follow(status.data) : apply({ problem: status.code });
    }, [apply, follow, serverGuid]);

    const live = useLive(serverGuid, follow, refresh);
    const down = live.state === "connecting" || live.state === "reconnecting";
    useEffect(() => {
        if (!down) return;
        const timer = setInterval(refresh, POLL_MILLISECONDS);
        return () => clearInterval(timer);
    }, [down, refresh]);

    /** Shows what came of an action; `text` replaces the usual wording of an error code. */
    const report = useCallback((place: NoticePlace, result: { code?: V2ErrorCode; saveName?: string; text?: string }) => {
        const { code = null, saveName = "", text } = result;
        apply({ notice: { place, error: code !== null, text: text ?? t(`error.${code}`, { name: saveName }), code, at: Date.now() } });
    }, [apply, t]);

    /** Applies a server the API just returned, dropping any older answer still under way. */
    const setServer = useCallback((server: V2ServerView) => {
        loadedFor.current = null;
        apply({ server, notice: null });
    }, [apply]);

    /** Opens an operation, showing it at once so its end is noticed even when it is quick; false when it was refused. */
    const operate = useCallback(async (place: NoticePlace, operation: V2Operation, body?: object): Promise<boolean> => {
        apply({ notice: null });
        const result = operation === "delete"
            ? await requestV2(serverGuid, "", "DELETE")
            : await requestV2(serverGuid, operation, "POST", body);
        if (!result.ok) {
            report(place, result);
            void refresh();
            return false;
        }
        apply({ status: { ...NO_DETAILS, last_operation: latest.current.status?.last_operation ?? null, kind: "BUSY", active_operation: operation } });
        return true;
    }, [apply, refresh, report, serverGuid]);

    /** Starts, stops or restarts the game, which answers only once the host has done it; false when it was refused. */
    const power = useCallback(async (action: PowerAction): Promise<boolean> => {
        apply({ pending: action, notice: null });
        const result = await requestV2<V2DisplayStatus>(serverGuid, action, "POST");
        apply({ pending: null });
        if (!result.ok) {
            report("power", result);
            void refresh();
            return false;
        }
        // This answer is about the container only; the results of operations stay what they were.
        apply({ status: { ...result.data, last_operation: latest.current.status?.last_operation ?? null } });
        report("power", { text: t(`power.${action}Done`) });
        return true;
    }, [apply, refresh, report, serverGuid, t]);

    return { state, live, report, setServer, operate, power, clearNotice: useCallback(() => apply({ notice: null }), [apply]) };
}

export type ServerView = ReturnType<typeof useServer>;

/** Whether the API accepts files and operations now: the server has a reachable host and nothing else runs. */
export function isReady({ status, pending }: ServerState): boolean {
    return pending === null && status !== null && ["LOADING", "RUNNING", "STOPPED", "EXITED"].includes(status.kind);
}

/** Whether the game runs, even if players cannot join yet. */
export function isRunning({ status }: ServerState): boolean {
    return status?.kind === "LOADING" || status?.kind === "RUNNING";
}

/** Whether the server has a machine but its game is not running. */
export function canStart({ status }: ServerState): boolean {
    return status?.kind === "STOPPED" || status?.kind === "EXITED";
}

/** Whether the server sleeps or is only now waking up, so it has no game and no address yet. */
export function isAsleep({ status }: ServerState): boolean {
    return status?.kind === "OFFLOADED" || status?.active_operation === "wake";
}
