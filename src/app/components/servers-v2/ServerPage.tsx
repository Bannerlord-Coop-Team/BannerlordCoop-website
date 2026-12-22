"use client";

import { LoaderCircle } from "lucide-react";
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
import type { Tab } from "./tabs";
import { isAsleep, useServer, type ServerView } from "./use-server";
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
    return <WorkspaceShell name={server.name} state={<StatePill view={view} />} tab={current} locked={installing} onTab={openTab} banner={<ServerBanners view={view} isMaintainer={isMaintainer} />}
        address={!isAsleep(view.state) && <JoinAddress server={server} shown={addressShown} onToggle={() => setAddressShown(!addressShown)} />}>
        {/* Panels stay mounted once opened, so the console keeps streaming and drafts survive a tab change. */}
        {opened.map((id) => <div key={id} hidden={current !== id} className="space-y-5">{panels[id]}</div>)}
    </WorkspaceShell>;
}

/** The name and tone of each state; a running operation is named instead. */
const STATES: Record<V2DisplayStatus["kind"], { name: string; tone: keyof typeof TONES }> = {
    LOADING: { name: "loading", tone: "busy" }, RUNNING: { name: "running", tone: "good" }, STOPPED: { name: "stopped", tone: "quiet" }, OFFLOADED: { name: "sleeping", tone: "quiet" },
    EXITED: { name: "crashed", tone: "bad" }, HOST_UNREACHABLE: { name: "unreachable", tone: "bad" }, HOST_OUT_OF_SERVICE: { name: "outOfService", tone: "bad" },
    BUSY: { name: "unknown", tone: "busy" }, DELETED: { name: "unknown", tone: "quiet" },
};
const TONES = { good: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200", bad: "border-red-400/40 bg-red-400/10 text-red-200", busy: "border-gold/40 bg-gold/10 text-gold", quiet: "border-white/20 bg-white/5 text-foreground-muted" };

/** The pill beside the server's name that says what it is doing, or that the page has lost touch with it. */
function StatePill({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const { status, pending } = view.state;
    const reconnecting = view.live.state === "reconnecting";
    const { name, tone } = status === null ? { name: "unknown", tone: "quiet" as const } : STATES[status.kind];
    const busy = reconnecting || pending !== null || tone === "busy";

    /** The most urgent thing to say. */
    function label() {
        if (reconnecting) return t("state.reconnecting");
        if (pending !== null) return t(`state.${pending === "stop" ? "stopping" : "starting"}`);
        if (status?.active_operation) return t(`operation.${status.active_operation}`);
        return t(`state.${name}`);
    }

    return <span role="status" className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${TONES[busy ? "busy" : tone]}`}>
        {reconnecting ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" /> : <span aria-hidden="true" className={`size-1.5 rounded-full bg-current ${busy ? "animate-pulse motion-reduce:animate-none" : ""}`} />}{label()}</span>;
}
