"use client";

import { ServerDirectoryTable, type ManagedServerDirectoryEntry } from "@/app/components/servers/ServerDirectoryTable";
import { useTranslations } from "@/app/lib/localization/client";
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { directorySorts, parsePublicDirectoryQuery, replacePublicDirectoryQuery, type PublicDirectoryQuery } from "./public-directory-query";

const selectClass = "min-h-10 w-full rounded-none border border-white/10 bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold";
const checkboxClass = "size-4 shrink-0 accent-gold";
const sortLabels = { default: "search.sortDefault", name: "table.name", players: "table.players", release: "search.release", password: "search.password" } as const;

/** Filters public inventory while localizing only its presentation. */
export function AllServersDirectory({
    servers,
    renderedAt,
    initialQuery = parsePublicDirectoryQuery({}),
}: {
    servers: readonly ManagedServerDirectoryEntry[];
    renderedAt: number;
    initialQuery?: PublicDirectoryQuery;
}) {
    const { t, number, locale } = useTranslations("servers");
    const [query, setQuery] = useState(initialQuery);
    const [checkedAt, setCheckedAt] = useState<number | null>(null);
    const asOf = Math.max(renderedAt, checkedAt ?? renderedAt);
    useEffect(() => {
        const onPopState = () => setQuery(parsePublicDirectoryQuery(Object.fromEntries(new URLSearchParams(window.location.search))));
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, []);
    useEffect(() => {
        const deadlines = servers.flatMap(server => server.playerCountExpiresAt ? [Date.parse(server.playerCountExpiresAt)] : []);
        let timer: number | undefined;
        function check() {
            window.clearTimeout(timer);
            const now = Date.now();
            setCheckedAt(now);
            const next = Math.min(...deadlines.filter(time => time > now));
            if (Number.isFinite(next)) timer = window.setTimeout(check, next - now);
        }
        check();
        document.addEventListener("visibilitychange", check);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener("visibilitychange", check);
        };
    }, [servers]);

    const filteredServers = useMemo(() => {
        const search = query.q.trim().toLocaleLowerCase(locale);
        const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
        type Entry = ManagedServerDirectoryEntry;
        const players = (a: Entry, b: Entry) => (b.players ?? -1) - (a.players ?? -1);
        const passwordRank = ({ passwordProtected }: Entry) => passwordProtected === false ? 0 : passwordProtected === true ? 2 : 1;
        const password = (a: Entry, b: Entry) => passwordRank(a) - passwordRank(b);
        const releaseRank = { stable: 0, nightly: 1 } as const;
        const release = (a: Entry, b: Entry) =>
            (a.releaseChannel ? releaseRank[a.releaseChannel] : 2) - (b.releaseChannel ? releaseRank[b.releaseChannel] : 2);
        const compare = {
            default: (a: Entry, b: Entry) => password(a, b) || players(a, b),
            name: () => 0,
            players,
            release,
            password,
        }[query.sort];

        return servers.map(server => server.playerCountExpiresAt
            && Date.parse(server.playerCountExpiresAt) <= asOf ? { ...server, players: null } : server
        ).filter(server =>
            (!query.open || server.passwordProtected !== true) &&
            (!query.active || (server.players ?? 0) > 0) &&
            (query.release === "all" || server.releaseChannel === query.release) &&
            (!search || server.name.toLocaleLowerCase(locale).includes(search) ||
                server.connectionType.toLocaleLowerCase(locale).includes(search) ||
                (server.connectionType === "Direct" && t("table.direct").toLocaleLowerCase(locale).includes(search))),
        ).sort((a, b) => compare(a, b) || names.compare(a.name, b.name));
    }, [query, servers, t, locale, asOf]);

    function update(patch: Partial<PublicDirectoryQuery>) {
        const next = { ...query, ...patch };
        setQuery(next);
        replacePublicDirectoryQuery(next);
    }

    return (
        <div>
            <div className="mb-4 flex flex-col gap-3 border border-white/10 bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-md">
                    <label htmlFor="server-search" className="sr-only">
                        {t("search.label")}
                    </label>
                    <Search
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-foreground-dim"
                    />
                    <input
                        id="server-search"
                        type="search"
                        value={query.q}
                        maxLength={200}
                        onChange={(event) => update({ q: event.target.value })}
                        placeholder={t("search.placeholder")}
                        className="min-h-11 w-full border border-white/10 bg-background py-2 pl-10 pr-10 text-sm text-foreground outline-none transition-colors placeholder:text-foreground-dim focus:border-gold/50 focus:ring-1 focus:ring-gold/40"
                    />
                    {query.q && (
                        <button
                            type="button"
                            onClick={() => update({ q: "" })}
                            aria-label={t("search.clear")}
                            className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center text-foreground-dim transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                        >
                            <X aria-hidden="true" className="size-4" />
                        </button>
                    )}
                </div>

                <div className="flex items-center justify-between gap-5 sm:justify-end">
                    <span className="font-label text-xs uppercase tracking-wide text-foreground-muted">
                        {t("search.publicOnly")}
                    </span>
                    <p className="whitespace-nowrap font-label text-xs font-semibold tabular-nums text-foreground-dim" aria-live="polite">
                        {t("search.shown", { count: filteredServers.length, countLabel: number(filteredServers.length) })}
                    </p>
                </div>
            </div>

            <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-3 border border-white/10 bg-surface p-3 text-sm text-foreground-muted">
                <label className="grid min-w-32 flex-1 gap-1 sm:flex-none">
                    {t("search.sort")}
                    <select className={selectClass} value={query.sort} onChange={event => update({ sort: parsePublicDirectoryQuery({ sort: event.target.value }).sort })}>
                        {directorySorts.map(sort => <option key={sort} value={sort}>{t(sortLabels[sort])}</option>)}
                    </select>
                </label>
                <label className="grid min-w-32 flex-1 gap-1 sm:flex-none">
                    {t("search.release")}
                    <select className={selectClass} value={query.release} onChange={event => update({ release: parsePublicDirectoryQuery({ release: event.target.value }).release })}>
                        <option value="all">{t("search.allReleases")}</option>
                        <option value="stable">{t("table.release.stable")}</option>
                        <option value="nightly">{t("table.release.nightly")}</option>
                    </select>
                </label>
                <label className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" className={checkboxClass} checked={query.open} onChange={event => update({ open: event.target.checked })} />
                    {t("search.openOnly")}
                </label>
                <label className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" className={checkboxClass} checked={query.active} onChange={event => update({ active: event.target.checked })} />
                    {t("search.activeOnly")}
                </label>
            </div>

            <ServerDirectoryTable
                servers={filteredServers}
                emptyMessage={t("search.empty")}
                compact
            />
        </div>
    );
}
