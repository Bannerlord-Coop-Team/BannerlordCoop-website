import { useCallback, useRef, useState } from "react";
import type { V2Backup, V2DisplayStatus, V2ErrorCode, V2Operation, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { followLink, requestV2 } from "./client";
import { useLive } from "./use-live";

/** How long the server view and backups may lag behind what no status tells, such as a renewed membership. */
const RELOAD_MILLISECONDS = 60_000;
/** How long an error about a passing condition stays once the API answers normally again. */
const TRANSIENT_ERROR_MILLISECONDS = 10_000;
const TRANSIENT_CODES: ReadonlySet<V2ErrorCode | null> = new Set<V2ErrorCode>(["UNAVAILABLE", "HOST_UNREACHABLE", "BUSY", "PLACEMENT_CONFLICT", "RATE_LIMITED", "FUNDING_UNKNOWN", "INTERNAL"]);

export type PowerAction = "start" | "stop" | "restart";
/** The part of the page an action's result appears in. */
export type NoticePlace = "power" | "log" | "backups" | "campaigns" | "config" | "mods" | "settings" | "password" | "managers" | "machine" | "recover" | "delete";
/** What came of an action: the API's refusal, or the page's own words. */
type ActionResult = { code: V2ErrorCode; saveName?: string } | { text: string; error?: boolean };
/** `code` is null for the page's own words. */
type Notice = { error: boolean; text: string; code: V2ErrorCode | null; at: number };
type Notices = Partial<Record<NoticePlace, Notice>>;

export type ServerState = {
    server: V2ServerView;
    /** Null until the API could tell. */
    status: V2DisplayStatus | null;
    /** Null until loaded. */
    backups: V2Backup[] | null;
    /** Why the backups could not be loaded the last time. */
    backupsProblem: V2ErrorCode | null;
    /** Why the last refresh failed; everything else then shows the last known state. */
    problem: V2ErrorCode | null;
    /** The start, stop or restart the API is still carrying out. */
    pending: PowerAction | null;
    /** How the last action in each part of the page went. */
    notices: Notices;
};

/** Whether the server itself changed, not only how far its operation is. */
function hasChanged(before: V2DisplayStatus | null, now: V2DisplayStatus): boolean {
    return before?.kind !== now.kind || before.active_operation !== now.active_operation || before.last_operation?.finished_at !== now.last_operation?.finished_at;
}

/** Whether a notice's time is over: the server changed, or the condition was a passing one. */
function isOver(place: string, { code, at }: Notice, changed: boolean): boolean {
    // A saved or refused change stays so whatever the server does; only a power or log result is about its state.
    const isAboutFile = code === null && place !== "power" && place !== "log";
    if (isAboutFile) return false;
    return changed || (TRANSIENT_CODES.has(code) && Date.now() - at > TRANSIENT_ERROR_MILLISECONDS);
}

/** Keeps one server's state current and carries out the viewer's actions on it. */
export function useServer(initial: { server: V2ServerView; status: V2DisplayStatus | null }) {
    const { t } = useTranslations("server-v2");
    const [state, setState] = useState<ServerState>({ ...initial, backups: null, backupsProblem: null, problem: null, pending: null, notices: {} });
    const latest = useRef(state);
    /** The newest load of the server view and backups, and the status it was for; null when they must be loaded again. */
    const load = useRef<{ status: V2DisplayStatus; at: number } | null>(null);
    const serverGuid = initial.server.server_guid;

    const apply = useCallback((change: Partial<ServerState>) => {
        latest.current = { ...latest.current, ...change };
        setState(latest.current);
    }, []);

    /** Loads what a status leaves out: the server view and its backups. */
    const reload = useCallback(async (status: V2DisplayStatus) => {
        const current = { status, at: Date.now() };
        load.current = current;
        const [server, loaded] = await Promise.all([requestV2<V2ServerView>(serverGuid, ""), requestV2<V2Backup[]>(serverGuid, "backups")]);
        // Something newer took over meanwhile.
        if (load.current !== current) return;
        // The next status then loads both again.
        if (!server.ok || !loaded.ok) load.current = null;
        apply(loaded.ok ? { backups: loaded.data, backupsProblem: null } : { backupsProblem: loaded.code });
        apply(server.ok ? { server: server.data, problem: null } : { problem: server.code });
    }, [apply, serverGuid]);

    /** Applies the server's new status; after a real change, and every minute, the rest is loaded again too. */
    const follow = useCallback(async (status: V2DisplayStatus) => {
        const before = latest.current;
        const changed = hasChanged(before.status, status);
        apply({ status, notices: Object.fromEntries(Object.entries(before.notices).filter(([place, notice]) => !isOver(place, notice, changed))) });
        const isFresh = load.current !== null && !hasChanged(load.current.status, status) && Date.now() - load.current.at < RELOAD_MILLISECONDS;
        return isFresh ? apply({ problem: null }) : reload(status);
    }, [apply, reload]);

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
        apply({ notices: { ...latest.current.notices, [place]: { ...notice, at: Date.now() } } });
    }, [apply, t]);

    /** Takes away how the last action in one part of the page went. */
    const clearNotice = useCallback((place: NoticePlace) => {
        const notices = { ...latest.current.notices };
        delete notices[place];
        apply({ notices });
    }, [apply]);

    /** Applies a server the API just returned, dropping any older answer still under way. */
    const setServer = useCallback((server: V2ServerView) => {
        load.current = null;
        apply({ server });
    }, [apply]);

    /** Opens an operation; false when it was refused. */
    const operate = useCallback(async (place: NoticePlace, operation: V2Operation, body?: object): Promise<boolean> => {
        clearNotice(place);
        const result = operation === "delete"
            ? await requestV2(serverGuid, "", "DELETE")
            : await requestV2(serverGuid, operation, "POST", body);
        // First, because the status may have changed, which takes older errors away.
        await refresh();
        if (!result.ok) report(place, result);
        return result.ok;
    }, [clearNotice, refresh, report, serverGuid]);

    /** Runs an action the API answers only once the host has done it, and says `done` in its place; false when it was refused. */
    const act = useCallback(async (place: NoticePlace, pending: PowerAction, path: string, done: string, body?: object): Promise<boolean> => {
        clearNotice(place);
        apply({ pending });
        const result = await requestV2(serverGuid, path, "POST", body);
        await refresh();
        apply({ pending: null });
        report(place, result.ok ? { text: done } : result);
        return result.ok;
    }, [apply, clearNotice, refresh, report, serverGuid]);

    /** Starts, stops or restarts the game. */
    const power = useCallback((action: PowerAction, place: NoticePlace = "power") => act(place, action, action, t(`power.${action}Done`)), [act, t]);

    /** The warning to append to a question that restarts the game into another campaign; empty while no game runs. */
    const interruption = isRunning(state) ? `\n\n${t("campaigns.interrupts")}` : "";

    /** Restarts the game into another of its campaigns, or into a new one. */
    const playCampaign = useCallback((kind: "select" | "new", name: string) =>
        act("campaigns", "restart", `campaign/${kind}`, t("campaigns.plays", { name }), { save_name: name }), [act, t]);

    /** Restarts the game into an autosave, which becomes a campaign of its own. */
    const playAutosave = useCallback((saveName: string) =>
        act("backups", "restart", "campaign/select", t("autosaves.loaded"), { save_name: saveName }), [act, t]);

    /** Has the browser download a file from the link the API signs for it, so no file passes through the page. */
    const download = useCallback(async (place: NoticePlace, path: string, method?: "GET" | "POST", body?: object) => {
        clearNotice(place);
        const result = await requestV2<{ url: string }>(serverGuid, path, method, body);
        if (!result.ok) return report(place, result);
        followLink(result.data.url);
        report(place, { text: t("download.started") });
    }, [clearNotice, report, serverGuid, t]);

    return { state, live, report, setServer, operate, power, interruption, playCampaign, playAutosave, download, clearNotice };
}

export type ServerView = ReturnType<typeof useServer>;

/** Whether the API accepts files and operations now: the server has a reachable host and nothing else runs. */
export function isReady(state: ServerState): boolean {
    return state.pending === null && isOnMachine(state);
}

/** Whether the server has a reachable host, also while an action is under way. */
export function isOnMachine(state: ServerState): boolean {
    return isRunning(state) || canStart(state);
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
