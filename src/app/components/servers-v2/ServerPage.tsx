"use client";

import { useState, type ReactNode } from "react";
import type { V2DisplayStatus, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { BackupsPanel } from "./BackupsPanel";
import { CampaignsCard } from "./CampaignsCard";
import { ConfigCard } from "./ConfigCard";
import { ConsolePanel } from "./ConsolePanel";
import { readableCode } from "./format";
import { ModsPanel } from "./ModsPanel";
import { ServerBanners, ServerProblem, isFinalProblem } from "./Notices";
import { SettingsPanel, useChannelLabel } from "./SettingsPanel";
import type { Tab } from "./tabs";
import { useServer, type ServerState, type ServerView } from "./use-server";
import { VisibilityPicker } from "./VisibilityPicker";
import { JoinAddress, WorkspaceShell } from "./WorkspaceShell";

/** Why files are out of reach, by status; any other state without them is a running operation. */
const BLOCKED: Partial<Record<string, string>> = { OFFLOADED: "files.sleeping", HOST_UNREACHABLE: "files.unreachable", HOST_OUT_OF_SERVICE: "error.HOST_OUT_OF_SERVICE", BUSY: "files.busy" };

type ServerPageProps = { server: V2ServerView; status: V2DisplayStatus | null; role: "owner" | "admin" | "manager"; initialTab: Tab };

/** The whole server page for a viewer the API let in. */
export function ServerPage({ server: initialServer, status: initialStatus, role, initialTab }: ServerPageProps) {
    const { t } = useTranslations("server-v2");
    const view = useServer({ server: initialServer, status: initialStatus });
    const { server, status, problem } = view.state;
    const [tab, setTab] = useState(initialTab);
    const [opened, setOpened] = useState<readonly Tab[]>([initialTab]);
    const [addressShown, setAddressShown] = useState(false);
    if (isFinalProblem(problem)) return <ServerProblem code={problem} tab={tab} />;

    const summary = `${readableCode(server.region_code)} · ${t(`role.${role}`)}`;
    if (server.deleted_at !== null) return <WorkspaceShell name={server.name} summary={summary} banner={<ServerBanners view={view} />} tab="console" locked><p className="rounded-lg border border-white/10 bg-surface p-5 text-sm text-foreground-muted">{t("problem.nothing")}</p></WorkspaceShell>;

    /** Shows a tab and remembers it in the address without a navigation. */
    function openTab(next: Tab) {
        setTab(next);
        if (!opened.includes(next)) setOpened([...opened, next]);
        const url = new URL(window.location.href);
        url.searchParams.set("tab", next);
        window.history.replaceState(null, "", url);
    }

    const installing = status?.active_operation === "install";
    const current = installing ? "console" : tab;
    const blocked = BLOCKED[status?.kind ?? ""] ? t(BLOCKED[status!.kind]!) : null;
    const panels: Record<Tab, ReactNode> = {
        console: <ConsolePanel view={view} onStarted={() => setAddressShown(true)} />,
        backups: <BackupsPanel view={view} />,
        "save-config": <><CampaignsCard view={view} blocked={blocked} /><ConfigCard view={view} blocked={blocked} /></>,
        mods: <ModsPanel />,
        settings: <SettingsPanel view={view} isOwner={role === "owner"} />,
    };
    return <WorkspaceShell name={server.name} tab={current} locked={installing} onTab={openTab} banner={<ServerBanners view={view} />}
        summary={<>{summary}<VisibilityPicker view={view} /></>} details={<StatusList view={view} />}
        address={<JoinAddress server={server} shown={addressShown} onToggle={() => setAddressShown(!addressShown)} />}>
        {/* Panels stay mounted once opened, so the console keeps streaming and drafts survive a tab change. */}
        {opened.map((id) => <div key={id} hidden={current !== id} className="space-y-5">{panels[id]}</div>)}
    </WorkspaceShell>;
}

/** Lifecycle names of the states in which the game itself says nothing. */
const LIFECYCLES: Partial<Record<string, string>> = { OFFLOADED: "sleeping", HOST_UNREACHABLE: "unreachable", HOST_OUT_OF_SERVICE: "outOfService" };

/** What the game does as far as the API tells; during an operation it does not. */
function gameState({ status, pending }: ServerState): string {
    if (pending !== null) return pending === "stop" ? "stopping" : "starting";
    if (status?.kind === "RUNNING") return "running";
    if (status?.kind === "EXITED") return "crashed";
    if (status?.kind === "STOPPED" || status?.kind === "OFFLOADED") return "stopped";
    return status?.active_operation === "wake" ? "starting" : "unknown";
}

/** The status line under the server's name. */
function StatusList({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const channelLabel = useChannelLabel();
    const { server, status } = view.state;
    const game = gameState(view.state);
    const lifecycle = status?.active_operation ? t(`operation.${status.active_operation}`) : t(`state.${LIFECYCLES[status?.kind ?? ""] ?? game}`);
    const entries = [[t("details.game"), t(`state.${game}`)], [t("details.lifecycle"), lifecycle], [t("details.channel"), channelLabel(server.release_channel)]];
    return <dl aria-label={t("details.label")} className="flex flex-wrap gap-x-6 gap-y-2 text-xs">{entries.map(([label, value]) =>
        <div key={label} className="flex max-w-full min-w-0 items-center gap-2"><dt className="shrink-0 text-foreground-muted">{label}</dt><dd title={value} className="max-w-64 min-w-0 truncate font-medium text-foreground">{value}</dd></div>)}</dl>;
}
