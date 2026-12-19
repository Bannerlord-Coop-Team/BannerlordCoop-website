"use client";

import { ArrowLeft, Copy, Database, Eye, EyeOff, FileJson, Puzzle, Settings2, Terminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { joinAddress, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass } from "./styles";
import type { Tab } from "./tabs";

const TABS: readonly { id: Tab; icon: typeof Terminal }[] = [
    { id: "console", icon: Terminal }, { id: "backups", icon: Database }, { id: "save-config", icon: FileJson }, { id: "mods", icon: Puzzle }, { id: "settings", icon: Settings2 },
];
const FEEDBACK_MILLISECONDS = 2_000;

/** The page frame: notices, identity, join address and the tab bar above the open tab. */
export function WorkspaceShell({ name, summary, details, address, banner, tab, locked = false, onTab, children }: {
    name: string; summary?: ReactNode; details?: ReactNode; address?: ReactNode; banner?: ReactNode;
    tab: Tab; /** Keeps every other tab closed, because there is nothing to show in it. */ locked?: boolean; onTab?: (tab: Tab) => void; children: ReactNode;
}) {
    const { t } = useTranslations("server-v2");
    return <main className="min-h-svh bg-background"><div className="site-container py-5 sm:py-6">
        <Link href="/servers" className="inline-flex items-center gap-2 text-sm text-foreground-muted hover:text-gold"><ArrowLeft className="size-4" aria-hidden="true" />{t("page.allServers")}</Link>
        {banner && <div className="mt-4 space-y-3 empty:hidden">{banner}</div>}
        <header className="mt-4 mb-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                    <h1 className="font-display text-2xl font-semibold break-words sm:text-4xl">{name}</h1>
                    {summary && <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-foreground-muted">{summary}</div>}
                </div>
                {address && <div className="min-w-0 lg:pt-1">{address}</div>}
            </div>
            {details && <div className="mt-4">{details}</div>}
        </header>
        <nav aria-label={t("page.sections")} className="mb-4 grid grid-cols-5 border-b border-white/10 sm:flex sm:gap-1">
            {TABS.map(({ id, icon: Icon }) => <button key={id} type="button" disabled={locked && id !== tab} aria-current={tab === id ? "page" : undefined} onClick={() => onTab?.(id)}
                className={`inline-flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 border-b-2 px-1 py-2 text-center text-xs focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-12 sm:flex-row sm:gap-2 sm:px-4 sm:text-sm ${tab === id ? "border-gold text-gold" : "border-transparent text-foreground-muted hover:text-foreground"}`}>
                <Icon className="size-4 shrink-0" aria-hidden="true" /><span className="max-w-full break-words hyphens-auto">{t(`tab.${id}`)}</span></button>)}
        </nav>
        {children}
    </div></main>;
}

/** The join address, hidden until asked for; shown shortened and copied in full. */
export function JoinAddress({ server, shown, onToggle }: { server: V2ServerView; shown: boolean; onToggle: () => void }) {
    const { t } = useTranslations("server-v2");
    const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
    const address = joinAddress(server);
    const toggle = t(shown ? "address.hide" : "address.show");
    useEffect(() => {
        if (copied === null) return;
        const timer = setTimeout(() => setCopied(null), FEEDBACK_MILLISECONDS);
        return () => clearTimeout(timer);
    }, [copied]);
    return <div className="flex flex-wrap items-center gap-2 text-sm">
        <span id="server-address" title={shown ? address?.full : undefined} className="font-mono break-all text-foreground-muted">{address === null ? t("address.none") : shown ? address.short : t("address.hidden")}</span>
        <button type="button" disabled={address === null} aria-controls="server-address" aria-expanded={shown} aria-label={toggle} title={toggle} onClick={onToggle} className={buttonClass}>{shown ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}</button>
        <button type="button" disabled={address === null} aria-live="polite" title={t("address.copyTitle")} onClick={() => navigator.clipboard.writeText(address!.full).then(() => setCopied("copied"), () => setCopied("failed"))} className={buttonClass}>
            <Copy className="size-4" aria-hidden="true" />{t(copied === null ? "address.copy" : `address.${copied}`)}</button>
    </div>;
}
