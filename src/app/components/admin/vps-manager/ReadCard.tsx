"use client";

import { LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { LocalDateTime } from "@/app/components/admin/LocalDateTime";
import type { SourceState } from "./use-reads";

const buttonClass = "inline-flex min-h-9 items-center gap-1.5 border border-white/15 px-3 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-foreground-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";

/** The oldest `asOf` among loaded sources, since the card is only as fresh as its stalest read. */
function oldestAsOf(sources: readonly SourceState[]): string | null {
    const times = sources.map((source) => source.asOf).filter((value) => value !== null).sort();
    return times[0] ?? null;
}

/** A card that owns its reads: spinner on first load (UI2), its own errors with retry (UI3), kept data with "as of" while refreshing (UI5). */
export function ReadCard({ title, sources, onRefresh, controls, children }: {
    title: string;
    sources: readonly SourceState[];
    onRefresh: () => void;
    controls?: ReactNode;
    children: ReactNode;
}) {
    const hasData = sources.some((source) => source.hasData);
    const fetching = sources.some((source) => source.isFetching);
    const loading = !hasData && sources.some((source) => !source.error);
    const asOf = oldestAsOf(sources);

    return (
        <section aria-label={title} aria-busy={fetching} className="border border-white/10 bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="font-display text-2xl font-semibold text-foreground">{title}</h2>
                <div className="flex flex-wrap items-center gap-3 text-xs text-foreground-muted">
                    {asOf && <span>As of <LocalDateTime value={asOf} /></span>}
                    {hasData && fetching && <span role="status" className="inline-flex items-center gap-1"><LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> Refreshing</span>}
                    <button type="button" className={buttonClass} onClick={onRefresh} disabled={fetching}>
                        <RefreshCw aria-hidden="true" className="size-3.5" /> Refresh
                    </button>
                </div>
            </div>
            {controls}
            {sources.filter((source) => source.error).map((source) => <SourceError key={source.label} source={source} />)}
            {loading && (
                <p role="status" className="mt-6 flex items-center gap-2 text-sm text-foreground-muted">
                    <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Loading…
                </p>
            )}
            {hasData && <div className="mt-4">{children}</div>}
        </section>
    );
}

/** One failed read inside a card, with a retry that re-runs only that read (UI3). */
function SourceError({ source }: { source: SourceState }) {
    return (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 border-l-2 border-crimson bg-crimson/10 px-4 py-3 text-sm text-red-200">
            <span className="inline-flex items-center gap-2"><TriangleAlert aria-hidden="true" className="size-4" /> {source.label}: {source.error?.message}</span>
            <button type="button" className={buttonClass} onClick={source.retry} disabled={source.isFetching}>
                {source.isFetching ? "Retrying…" : "Retry"}
            </button>
        </div>
    );
}
