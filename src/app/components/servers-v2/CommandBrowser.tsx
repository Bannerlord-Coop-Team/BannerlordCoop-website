"use client";

import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { useId, useState } from "react";
import data from "@/app/cheats/commands.json";
import { isPublishedCheat } from "@/app/cheats/debugOnly";
import { idLookupOutputs } from "@/app/cheats/idLookups";
import { translateCheat } from "@/app/cheats/translation";
import { useTranslations } from "@/app/lib/localization/client";

const COMMANDS = data.commands.filter((command) => command.side !== "client" && isPublishedCheat(command));
const NAMES = COMMANDS.map(({ usage }) => usage.split(/\s/u, 1)[0]);
const FILTERS = ["all", "ids", "inspect", "gameplay"] as const;
type Filter = (typeof FILTERS)[number];

/** The rest of the first matching command name, up to its next dot; empty once arguments are typed. */
export function completeCommand(draft: string): string {
    if (!draft || /\s/u.test(draft)) return "";
    const match = NAMES.find((name) => name.startsWith(draft) && name !== draft);
    if (!match) return "";
    const dot = match.indexOf(".", draft.length);
    return match.slice(draft.length, dot < 0 ? undefined : dot + 1);
}

/** The searchable list of game commands; picking one puts it into the command field. */
export function CommandBrowser({ disabled, onSelect }: { disabled: boolean; onSelect: (command: string) => void }) {
    const { t } = useTranslations("server-v2");
    const cheats = useTranslations("cheats");
    const id = useId();
    const [expanded, setExpanded] = useState(false);
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [category, setCategory] = useState("");
    const open = expanded && !disabled;
    const labels: Record<Filter, string> = { all: cheats.t("ui.kindAll"), ids: t("browser.ids"), inspect: cheats.t("ui.kindInspect"), gameplay: cheats.t("ui.kindGameplay") };
    const commands = COMMANDS.map((command) => ({
        usage: command.usage,
        description: translateCheat(cheats.t, `command.${command.command}.summary`, command.summary),
        category: translateCheat(cheats.t, `category.${command.category.toLowerCase().replaceAll(" ", "_")}`, command.category),
        inspect: command.kind === "inspect",
        returns: idLookupOutputs[command.command],
    }));
    const categories = [...new Set(commands.map((command) => command.category))].sort((a, b) => a.localeCompare(b));
    const search = query.trim().toLowerCase();
    const matching = commands.filter((command) => (!category || command.category === category) && `${command.usage} ${command.description} ${command.category}`.toLowerCase().includes(search));
    const ofKind = (kind: Filter) => matching.filter((command) => kind === "all" || (kind === "ids" ? command.returns : command.inspect === (kind === "inspect")));
    const shown = ofKind(filter);

    return <aside aria-label={t("browser.label")} className="min-w-0 rounded-lg border border-white/10 bg-surface">
        <button type="button" disabled={disabled} aria-expanded={open} aria-controls={id} onClick={() => setExpanded(!expanded)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-medium text-foreground-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40">{t("browser.open")}<ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" /></button>
        {open && <div id={id} className="border-t border-white/10 p-4">
            <div className="relative"><Search className="absolute top-3 left-3 size-4 text-foreground-muted" aria-hidden="true" />
                <input type="search" aria-label={t("browser.search")} placeholder={t("browser.placeholder")} value={query} onChange={(event) => setQuery(event.target.value)} className="w-full rounded-md border border-white/15 bg-background py-2.5 pr-3 pl-9 text-sm focus-visible:outline-2 focus-visible:outline-gold" /></div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
                <div role="group" aria-label={cheats.t("ui.type")} className="flex flex-wrap gap-2">{FILTERS.map((kind) => <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)} className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs focus-visible:outline-2 focus-visible:outline-gold ${filter === kind ? "border-gold/50 bg-gold/15 text-gold" : "border-white/15 text-foreground-muted hover:text-foreground"}`}>{labels[kind]}<span className="tabular-nums opacity-70">{ofKind(kind).length}</span></button>)}</div>
                <select aria-label={cheats.t("ui.categories")} value={category} onChange={(event) => setCategory(event.target.value)} className="min-h-8 rounded-full border border-white/15 bg-background px-3 text-xs text-foreground-muted focus-visible:outline-2 focus-visible:outline-gold"><option value="">{cheats.t("ui.categories")}</option>{categories.map((name) => <option key={name}>{name}</option>)}</select>
            </div>
            <ul className="mt-4 grid max-h-96 gap-x-6 divide-y divide-white/10 overflow-y-auto overscroll-contain pr-1 md:grid-cols-2">{shown.map(({ usage, description, returns }) => <li key={usage}>
                <button type="button" onClick={() => { onSelect(usage); setExpanded(false); }} className="flex w-full items-center justify-between gap-3 rounded px-1 py-3 text-left hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-gold">
                    <span className="min-w-0"><code className="block text-sm [overflow-wrap:anywhere]">{usage}</code><span className="mt-1 block text-[13px] leading-5 text-foreground-muted">{description}</span>
                        {returns && <span className="mt-1.5 inline-block rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 font-mono text-[11px] leading-5 text-emerald-300"><span className="sr-only">{t("browser.returns")} </span><span aria-hidden="true">→ </span>{returns.join(" · ")}</span>}</span>
                    <ChevronRight className="size-4 shrink-0 text-foreground-muted" aria-hidden="true" /></button></li>)}</ul>
            {shown.length === 0 && <p role="status" className="text-sm text-foreground-muted">{t("browser.empty")}</p>}
        </div>}
    </aside>;
}
