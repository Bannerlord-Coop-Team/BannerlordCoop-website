import { useCallback, useRef, useState } from "react";
import type { V2Backup, V2DisplayStatus, V2ErrorCode, V2Operation, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { requestV2 } from "./client";
import { useLive } from "./use-live";

/** How long the server view and backups may lag behind what no status tells, such as a renewed membership. */
const RELOAD_MILLISECONDS = 60_000;
/** How long an error about a passing condition stays once the API answers normally again. */
const TRANSIENT_ERROR_MILLISECONDS = 10_000;
const TRANSIENT_CODES: ReadonlySet<V2ErrorCode | null> = new Set<V2ErrorCode>(["UNAVAILABLE", "HOST_UNREACHABLE", "BUSY", "PLACEMENT_CONFLICT", "RATE_LIMITED", "FUNDING_UNKNOWN", "INTERNAL"]);

export type PowerAction = "start" | "stop" | "restart";
/** The part of the page an action's result appears in. */
export type NoticePlace = "power" | "backups" | "campaigns" | "config" | "settings" | "delete";
/** What came of an action: the API's refusal, or the page's own words. */
type ActionResult = { code: V2ErrorCode; saveName?: string } | { text: string; error?: boolean };
/** `code` is null for the page's own words. */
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

/** Whether the server itself changed, not only how far its operation is. */
function hasChanged(before: V2DisplayStatus | null, now: V2DisplayStatus): boolean {
    return before?.kind !== now.kind || before.active_operation !== now.active_operation || before.last_operation?.finished_at !== now.last_operation?.finished_at;
}

/** The notice, unless its time is over: the server changed, or the condition was a passing one. */
function remainingNotice(notice: Notice | null, changed: boolean): Notice | null {
    if (notice === null) return null;
    // A saved or refused file stays so whatever the server does; only a power result is about its state.
    const isAboutFile = notice.code === null && notice.place !== "power";
    if (isAboutFile) return notice;
    const passed = TRANSIENT_CODES.has(notice.code) && Date.now() - notice.at > TRANSIENT_ERROR_MILLISECONDS;
    return changed || passed ? null : notice;
}

/** Keeps one server's state current and carries out the viewer's actions on it. */
export function useServer(initial: { server: V2ServerView; status: V2DisplayStatus | null }) {
    const { t } = useTranslations("server-v2");
    const [state, setState] = useState<ServerState>({ ...initial, backups: null, problem: null, pending: null, notice: null });
    const latest = useRef(state);
    /** The newest load of the server view and backups, and the status it was for; null when they must be loaded again. */
    const load = useRef<{ status: V2DisplayStatus; at: number } | null>(null);
    const serverGuid = initial.server.server_guid;

    const apply = useCallback((change: Partial<ServerState>) => {
        latest.current = { ...latest.current, ...change };
        setState(latest.current);
    }, []);

    /** Applies the server's new status; a real change, and every minute, also loads what the status leaves out: the server view and its backups. */
    const follow = useCallback(async (status: V2DisplayStatus) => {
        const before = latest.current;
        apply({ status, notice: remainingNotice(before.notice, hasChanged(before.status, status)) });
        const isFresh = load.current !== null && !hasChanged(load.current.status, status) && Date.now() - load.current.at < RELOAD_MILLISECONDS;
        if (isFresh) return apply({ problem: null });

        const current = { status, at: Date.now() };
        load.current = current;
        const [server, loaded] = await Promise.all([requestV2<V2ServerView>(serverGuid, ""), requestV2<V2Backup[]>(serverGuid, "backups")]);
        // Something newer took over meanwhile.
        if (load.current !== current) return;
        // The next status then loads both again.
        if (!server.ok || !loaded.ok) load.current = null;
        if (loaded.ok) apply({ backups: loaded.data });
        apply(server.ok ? { server: server.data, problem: null } : { problem: server.code });
    }, [apply, serverGuid]);

    /** Asks for the status once; `refusal` is why the live connection was refused for good, if it was, and explains a failure best. */
    const refresh = useCallback(async (refusal: V2ErrorCode | null = null) => {
        const before = latest.current.status;
        const status = await requestV2<V2DisplayStatus>(serverGuid, "status");
        // The live connection was faster, and this answer may be older.
        if (latest.current.status !== before) return;
        if (!status.ok) return apply({ problem: refusal ?? status.code });
        return follow(status.data);
    }, [apply, follow, serverGuid]);

    const live = useLive(serverGuid, follow, refresh);

    /** Shows what came of an action. */
    const report = useCallback((place: NoticePlace, result: ActionResult) => {
        const notice = "code" in result
            ? { error: true, code: result.code, text: t(`error.${result.code}`, { name: result.saveName ?? "" }) }
            : { error: result.error ?? false, code: null, text: result.text };
        apply({ notice: { place, ...notice, at: Date.now() } });
    }, [apply, t]);

    /** Applies a server the API just returned, dropping any older answer still under way. */
    const setServer = useCallback((server: V2ServerView) => {
        load.current = null;
        apply({ server, notice: null });
    }, [apply]);

    /** Opens an operation; false when it was refused. */
    const operate = useCallback(async (place: NoticePlace, operation: V2Operation, body?: object): Promise<boolean> => {
        apply({ notice: null });
        const result = operation === "delete"
            ? await requestV2(serverGuid, "", "DELETE")
            : await requestV2(serverGuid, operation, "POST", body);
        // First, because the status may have changed, which takes older errors away.
        await refresh();
        if (!result.ok) report(place, result);
        return result.ok;
    }, [apply, refresh, report, serverGuid]);

    /** Starts, stops or restarts the game, which answers only once the host has done it; false when it was refused. */
    const power = useCallback(async (action: PowerAction): Promise<boolean> => {
        apply({ pending: action, notice: null });
        const result = await requestV2(serverGuid, action, "POST");
        await refresh();
        apply({ pending: null });
        report("power", result.ok ? { text: t(`power.${action}Done`) } : result);
        return result.ok;
    }, [apply, refresh, report, serverGuid, t]);

    return { state, live, report, setServer, operate, power, clearNotice: useCallback(() => apply({ notice: null }), [apply]) };
}

export type ServerView = ReturnType<typeof useServer>;

/** Whether the API accepts files and operations now: the server has a reachable host and nothing else runs. */
export function isReady(state: ServerState): boolean {
    return state.pending === null && (isRunning(state) || canStart(state));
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
