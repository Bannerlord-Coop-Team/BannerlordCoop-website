"use client";

import { useState, type ReactNode } from "react";
import { isFinalCode, type V2DisplayStatus, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { BackupsPanel, DeletedServerBackups } from "./BackupsPanel";
import { CampaignsCard } from "./CampaignsCard";
import { ConfigCard } from "./ConfigCard";
import { ConsolePanel } from "./ConsolePanel";
import { ModsPanel } from "./ModsPanel";
import { OperationNotice, ServerBanners, ServerProblem } from "./Notices";
import { SettingsPanel } from "./SettingsPanel";
import { StatePill } from "./StatePill";
import type { Tab } from "./tabs";
import { isAsleep, useServer } from "./use-server";
import { JoinAddress, WorkspaceShell } from "./WorkspaceShell";

/** Why files are out of reach, by status; any other state without them is a running operation. */
const BLOCKED: Partial<Record<string, string>> = { OFFLOADED: "files.sleeping", HOST_UNREACHABLE: "files.unreachable", HOST_OUT_OF_SERVICE: "error.HOST_OUT_OF_SERVICE", BUSY: "files.busy" };

type ServerPageProps = { server: V2ServerView; status: V2DisplayStatus | null; isOwner: boolean; isMaintainer?: boolean; initialTab: Tab };

/** The whole server page for a viewer the API let in. */
export function ServerPage({ server: initialServer, status: initialStatus, isOwner, isMaintainer = false, initialTab }: ServerPageProps) {
    const { t } = useTranslations("server-v2");
    const view = useServer({ server: initialServer, status: initialStatus });
    const { server, status, backups, problem } = view.state;
    const [tab, setTab] = useState(initialTab);
    const [opened, setOpened] = useState<readonly Tab[]>([initialTab]);
    const [addressShown, setAddressShown] = useState(false);
    if (isFinalCode(problem)) return <ServerProblem code={problem} tab={tab} />;

    // Until the backups are known, their card says that they load or why they cannot be listed.
    const nothingToOffer = !isOwner || backups?.length === 0;
    // A server whose installation failed is deleted, so this is where its owner reads why.
    if (server.deleted_at !== null) return <WorkspaceShell name={server.name} tab="console" locked
        banner={<><ServerBanners view={view} /><OperationNotice view={view} operations={["install"]} /></>}>
        {nothingToOffer
            ? <p className="rounded-lg border border-white/10 bg-surface p-5 text-sm text-foreground-muted">{t("problem.nothing")}</p>
            : <DeletedServerBackups view={view} />}
    </WorkspaceShell>;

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
        backups: <BackupsPanel view={view} blocked={blocked} />,
        campaigns: <CampaignsCard view={view} blocked={blocked} />,
        config: <ConfigCard view={view} blocked={blocked} />,
        mods: <ModsPanel view={view} blocked={blocked} />,
        settings: <SettingsPanel view={view} blocked={blocked} isOwner={isOwner} />,
    };
    return <WorkspaceShell name={server.name} state={<StatePill status={status} pending={view.state.pending} reconnecting={view.live.state === "reconnecting"} />} tab={current} locked={installing} onTab={openTab} banner={<ServerBanners view={view} isMaintainer={isMaintainer} />}
        address={!isAsleep(view.state) && <JoinAddress server={server} shown={addressShown} onToggle={() => setAddressShown(!addressShown)} />}>
        {/* Panels stay mounted once opened, so the console keeps streaming and drafts survive a tab change. */}
        {opened.map((id) => <div key={id} hidden={current !== id} className="space-y-5">{panels[id]}</div>)}
    </WorkspaceShell>;
}
