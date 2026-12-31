"use client";

import { useTranslations } from "@/app/lib/localization/client";
import type {
    DirectoryServer,
    HostedServerStatus,
} from "@/app/lib/hosting/servers";
import { ChevronRight, LockKeyhole, Server } from "lucide-react";
import { CopyJoinButton } from "./CopyJoinButton";
import Link from "next/link";
import type { ReleaseChannel } from "../../../../supabase/functions/_shared/server-release-contract";

export type ManagedServerDirectoryEntry = Omit<
    DirectoryServer,
    "players" | "status"
> & {
    players: number | null;
    playerCountExpiresAt?: string | null;
    status: HostedServerStatus | "Unknown" | "Asleep" | "Starting";
    releaseChannel?: ReleaseChannel;
    passwordProtected?: boolean;
    manageUrl?: string;
};

type ServerDirectoryTableProps = {
    servers: readonly ManagedServerDirectoryEntry[];
    showManage?: boolean;
    compact?: boolean;
    emptyMessage: string;
};

const connectionTypeStyles = {
    Direct: "border-sky-400/20 bg-sky-400/[0.07] text-sky-300",
    Steam: "border-indigo-400/20 bg-indigo-400/[0.07] text-indigo-300",
    GOG: "border-violet-400/20 bg-violet-400/[0.07] text-violet-300",
} as const;
const badgeClass = "inline-flex border px-1.5 py-1 font-label text-[0.65rem] font-semibold uppercase tracking-[0.14em] sm:px-2.5";
const compactTableClass = "max-sm:block max-sm:[&_thead]:sr-only max-sm:[&_tbody]:block max-sm:[&_tbody_tr]:grid max-sm:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-sm:[&_tbody_tr]:items-start max-sm:[&_td]:min-w-0 max-sm:[&_td]:px-3 max-sm:[&_td]:py-1 max-sm:[&_td:first-child]:pt-3 sm:min-w-240";

/** Renders localized inventory labels while preserving names, state codes and management routes. */
export function ServerDirectoryTable({
    servers,
    showManage = false,
    compact = false,
    emptyMessage,
}: ServerDirectoryTableProps) {
    const { t, number } = useTranslations("servers");
    if (servers.length === 0) {
        return (
            <div className="flex min-h-36 items-center justify-center border border-dashed border-white/15 bg-surface px-6 text-center text-sm text-foreground-muted">
                {emptyMessage}
            </div>
        );
    }

    return (
        <div className="overflow-x-auto border border-white/10 bg-surface">
            <table role="table" className={`w-full border-collapse text-left ${compact ? compactTableClass : "min-w-240"}`}>
                <thead role="rowgroup" className="border-b border-white/10 bg-white/[0.025]">
                    <tr role="row">
                        <th scope="col" className="px-5 py-3.5 font-label text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-foreground-dim sm:px-6">
                            {t("table.name")}
                        </th>
                        <th scope="col" className="px-5 py-3.5 font-label text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-foreground-dim sm:px-6">
                            {t("table.players")}
                        </th>
                        <th scope="col" className="px-5 py-3.5 font-label text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-foreground-dim sm:px-6">
                            {t("table.type")}
                        </th>
                        <th scope="col" className="px-5 py-3.5 text-right font-label text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-foreground-dim sm:px-6">
                            {t("table.actions")}
                        </th>
                    </tr>
                </thead>
                <tbody role="rowgroup">
                    {servers.map((server) => {
                        const isOnline = server.status === "Online";
                        const manageUrl = server.manageUrl ?? (showManage
                            ? `/servers/${encodeURIComponent(server.id)}`
                            : null);

                        return (
                            <tr key={server.id} role="row" className="group border-b border-white/10 last:border-b-0 hover:bg-white/[0.025]">
                                <td role="cell" className="px-5 py-4 sm:px-6 sm:py-5">
                                    <div className="flex items-center gap-3">
                                        <span className="hidden size-9 shrink-0 items-center justify-center border border-white/10 bg-background text-gold-muted sm:flex">
                                            <Server aria-hidden="true" className="size-4" />
                                        </span>
                                        <div className="min-w-0">
                                            <p className="font-label text-sm font-semibold uppercase tracking-[0.07em] text-foreground transition-colors group-hover:text-gold max-sm:wrap-anywhere sm:truncate">
                                                {server.name}
                                            </p>
                                            <p className="mt-1 flex items-center gap-1.5 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-foreground-muted">
                                                <span aria-hidden="true" className={`size-1.5 rounded-full ${isOnline ? "bg-emerald-400" : "bg-foreground-dim"}`} />
                                                {t(`table.status.${server.status}`)}
                                            </p>
                                            {server.status === "Asleep" && <p className="mt-1 max-w-sm text-sm text-foreground-muted">{t("table.sleepHint")}</p>}
                                        </div>
                                    </div>
                                </td>
                                <td role="cell" className={`px-5 py-4 font-label text-sm font-semibold tabular-nums text-foreground sm:whitespace-nowrap sm:px-6 sm:py-5 ${compact ? "max-sm:col-start-1 max-sm:row-start-2" : ""}`}>
                                    {compact && <span aria-hidden="true" className="mr-2 font-normal text-foreground-muted sm:hidden">{t("table.players")}</span>}
                                    <span>{server.players === null ? t("table.unknownPlayers") : number(server.players)}</span>
                                </td>
                                <td role="cell" className={`px-5 py-4 sm:px-6 sm:py-5 ${compact ? "max-sm:col-span-2 max-sm:row-start-3 max-sm:pb-3!" : ""}`}>
                                    <div className="flex flex-wrap items-start gap-1.5">
                                        <span className={`${badgeClass} ${connectionTypeStyles[server.connectionType]}`}>
                                            {server.connectionType === "Direct" ? t("table.direct") : server.connectionType}
                                        </span>
                                        {server.releaseChannel && <span className={`${badgeClass} border-gold/25 bg-gold/[0.07] text-gold`}>
                                            {t(`table.release.${server.releaseChannel}`)}
                                        </span>}
                                        {server.passwordProtected !== undefined && <span className={`${badgeClass} items-center gap-1 border-white/15 text-foreground-muted max-sm:wrap-anywhere`}>
                                            {server.passwordProtected && <LockKeyhole aria-hidden="true" className="size-3 shrink-0" />}
                                            {t(server.passwordProtected ? "table.passwordRequired" : "table.noPassword")}
                                        </span>}
                                    </div>
                                </td>
                                <td role="cell" className={`px-5 py-4 sm:px-6 sm:py-5 ${compact ? "max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 max-sm:pt-3!" : ""}`}>
                                    <div className="flex flex-wrap items-start justify-end gap-2">
                                        <CopyJoinButton
                                            address={server.connectionAddress ?? null}
                                            disabled={!isOnline && server.status !== "Asleep"}
                                        />
                                        {server.passwordProtected === true && (
                                            <span className="max-w-40 self-center text-right text-xs text-foreground-muted max-sm:max-w-32">
                                                {t("table.askOwnerForPassword")}
                                            </span>
                                        )}
                                        {manageUrl && (
                                            <Link
                                                href={manageUrl}
                                                className="inline-flex min-h-10 items-center justify-center gap-1.5 border border-gold/35 bg-gold/[0.07] px-4 font-label text-xs font-semibold uppercase tracking-[0.12em] text-gold transition-colors hover:border-gold/60 hover:bg-gold/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                                            >
                                                {t("table.manage")}
                                                <ChevronRight aria-hidden="true" className="size-3.5" />
                                            </Link>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
