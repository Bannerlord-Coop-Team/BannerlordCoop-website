import { useCallback, useEffect, useRef, useState } from "react";
import { operationOutcome, type V2Backup, type V2DisplayStatus, type V2ErrorCode, type V2Operation, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";

const BUSY_POLL_MILLISECONDS = 2_000;
/** Every API read writes an audit row, so an idle page asks rarely. */
const IDLE_POLL_MILLISECONDS = 15_000;
/** How long an error about a passing condition stays once the API answers normally again. */
const TRANSIENT_ERROR_MILLISECONDS = 10_000;
/** Crashes older than this are history rather than news. */
const RECENT_CRASH_MILLISECONDS = 24 * 60 * 60_000;
const TRANSIENT_CODES: ReadonlySet<V2ErrorCode | null> = new Set<V2ErrorCode>(["UNAVAILABLE", "HOST_UNREACHABLE", "BUSY", "PLACEMENT_CONFLICT", "RATE_LIMITED", "FUNDING_UNKNOWN", "INTERNAL"]);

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
    /** The operation that ended most recently while this page was open. */
    finished: { operation: V2Operation; outcome: "done" | "failed" | "unknown" } | null;
    /** When the game last stopped unexpectedly, if that was recent. */
    crashedAt: string | null;
};

/** The newest crash that is still news. */
function recentCrash(server: V2ServerView): string | null {
    const crashedAt = server.crash_notices.at(-1)?.occurred_at;
    return crashedAt !== undefined && Date.now() - Date.parse(crashedAt) < RECENT_CRASH_MILLISECONDS ? crashedAt : null;
}

/** Keeps one server's state current and carries out the viewer's actions on it. */
export function useServer(initial: { server: V2ServerView; status: V2DisplayStatus | null }) {
    const { t } = useTranslations("server-v2");
    const [state, setState] = useState<ServerState>({ ...initial, backups: null, problem: null, pending: null, notice: null, finished: null, crashedAt: null });
    const latest = useRef(state);
    const run = useRef(0);
    const serverGuid = initial.server.server_guid;

    const apply = useCallback((change: Partial<ServerState>) => {
        latest.current = { ...latest.current, ...change };
        setState(latest.current);
    }, []);

    const refresh = useCallback(async () => {
        const current = ++run.current;
        const [status, server] = await Promise.all([requestV2<V2DisplayStatus>(serverGuid, "status"), requestV2<V2ServerView>(serverGuid, "")]);
        if (current !== run.current) return;
        if (!status.ok) return apply({ problem: status.code });
        if (!server.ok) return apply({ problem: server.code });

        const before = latest.current;
        const changed = before.status?.kind !== status.data.kind || before.status.active_operation !== status.data.active_operation;
        let { backups, finished, notice } = before;
        if (changed || backups === null) {
            const result = await requestV2<V2Backup[]>(serverGuid, "backups");
            if (current !== run.current) return;
            if (result.ok) backups = result.data;
        }
        const ended = changed && before.status?.kind === "BUSY" ? before.status.active_operation : null;
        // The host skips an automatic hibernation while someone plays, so one that changed nothing is no news.
        if (ended !== null && ended !== "hibernate") {
            finished = {
                operation: ended,
                outcome: operationOutcome(ended, { server: before.server, newestBackupId: before.backups?.[0]?.backup_id },
                    { server: server.data, newestBackupId: backups?.[0]?.backup_id }),
            };
        }
        const passed = notice?.error && (changed || (TRANSIENT_CODES.has(notice.code) && Date.now() - notice.at > TRANSIENT_ERROR_MILLISECONDS));
        if (passed) notice = null;
        apply({ server: server.data, status: status.data, backups, finished, notice, problem: null, crashedAt: recentCrash(server.data) });
    }, [apply, serverGuid]);

    const busy = state.status?.kind === "BUSY";
    useEffect(() => {
        const refreshIfVisible = () => { if (document.visibilityState === "visible") void refresh(); };
        const first = setTimeout(refreshIfVisible, 0);
        const timer = setInterval(refreshIfVisible, busy ? BUSY_POLL_MILLISECONDS : IDLE_POLL_MILLISECONDS);
        document.addEventListener("visibilitychange", refreshIfVisible);
        return () => {
            clearTimeout(first);
            clearInterval(timer);
            document.removeEventListener("visibilitychange", refreshIfVisible);
        };
    }, [busy, refresh]);

    /** Shows what came of an action; `text` replaces the usual wording of an error code. */
    const report = useCallback((place: NoticePlace, result: { code?: V2ErrorCode; saveName?: string; text?: string }) => {
        const { code = null, saveName = "", text } = result;
        apply({ notice: { place, error: code !== null, text: text ?? t(`error.${code}`, { name: saveName }), code, at: Date.now() } });
    }, [apply, t]);

    /** Applies a server the API just returned, dropping any older answer still under way. */
    const setServer = useCallback((server: V2ServerView) => {
        run.current += 1;
        apply({ server, notice: null });
    }, [apply]);

    /** Opens an operation, showing it at once so its end is noticed even when it is quick; false when it was refused. */
    const operate = useCallback(async (place: NoticePlace, operation: V2Operation, body?: object): Promise<boolean> => {
        apply({ notice: null, finished: null });
        const result = operation === "delete"
            ? await requestV2(serverGuid, "", "DELETE")
            : await requestV2(serverGuid, operation, "POST", body);
        if (!result.ok) {
            report(place, result);
            void refresh();
            return false;
        }
        run.current += 1;
        apply({ status: { kind: "BUSY", active_operation: operation, current_step: null, progress_percent: null, exit_code: null } });
        return true;
    }, [apply, refresh, report, serverGuid]);

    /** Starts, stops or restarts the game, which answers only once the host has done it; false when it was refused. */
    const power = useCallback(async (action: PowerAction): Promise<boolean> => {
        run.current += 1;
        apply({ pending: action, notice: null, finished: null });
        const result = await requestV2<V2DisplayStatus>(serverGuid, action, "POST");
        run.current += 1;
        apply({ pending: null });
        if (!result.ok) {
            report("power", result);
            void refresh();
            return false;
        }
        apply({ status: result.data });
        report("power", { text: t(`power.${action}Done`) });
        return true;
    }, [apply, refresh, report, serverGuid, t]);

    return { state, refresh, report, setServer, operate, power, clearNotice: useCallback(() => apply({ notice: null }), [apply]) };
}

export type ServerView = ReturnType<typeof useServer>;

/** Whether the API accepts files and operations now: the server has a reachable host and nothing else runs. */
export function isReady({ status, pending }: ServerState): boolean {
    return pending === null && status !== null && ["RUNNING", "STOPPED", "EXITED"].includes(status.kind);
}

/** Whether the server has a machine but its game is not running. */
export function canStart({ status }: ServerState): boolean {
    return status?.kind === "STOPPED" || status?.kind === "EXITED";
}

/** Whether the server sleeps or is only now waking up, so it has no game and no address yet. */
export function isAsleep({ status }: ServerState): boolean {
    return status?.kind === "OFFLOADED" || status?.active_operation === "wake";
}

/** Whether the server has a game whose console can be opened now; while it wakes or moves in there is none yet. */
export function hasConsole({ server, status }: ServerState): boolean {
    if (server.slot_id === null || status === null) return false;
    if (status.kind === "BUSY") return !["install", "wake", "recover", "delete"].includes(status.active_operation ?? "");
    return ["RUNNING", "STOPPED", "EXITED"].includes(status.kind);
}
