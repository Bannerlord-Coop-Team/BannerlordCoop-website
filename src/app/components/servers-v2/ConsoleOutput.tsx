"use client";

import { ArrowDown, LoaderCircle } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import type { TranscriptEntry } from "./transcript";

/** Scroll distance from the end that still counts as reading the newest line. */
const END_TOLERANCE_PIXELS = 24;
/** A time at the start of a log line; splitting on it puts every time at an odd index. */
const LINE_TIME = /^(\[\d{1,2}:\d{2}[\d:.]*\])/mu;

/** The live output, following the newest line unless the reader has scrolled back. */
export function ConsoleOutput({ entries, message, busy }: { entries: readonly TranscriptEntry[]; message: string; /** The connection is being made. */ busy: boolean }) {
    const { t } = useTranslations("server-v2");
    const output = useRef<HTMLDivElement>(null);
    const [following, setFollowing] = useState(true);
    const answered = entries.findLast((entry) => entry.kind === "command");
    useLayoutEffect(() => {
        if (following && output.current) output.current.scrollTop = output.current.scrollHeight;
    }, [entries, following, message]);
    return <div className="relative">
        <div ref={output} role="region" tabIndex={0} aria-label={t("console.output")} onScroll={({ currentTarget: box }) => setFollowing(box.scrollHeight - box.scrollTop - box.clientHeight <= END_TOLERANCE_PIXELS)}
            className="h-64 overflow-auto bg-background p-4 font-mono text-[13px] leading-6 sm:px-5 sm:text-sm sm:leading-7 break-words whitespace-pre-wrap text-foreground outline-gold sm:h-[min(44vh,28rem)] sm:min-h-64">
            {entries.map((entry) => entry.kind === "command" ? <Answer key={entry.key} entry={entry} /> : <PlainOutput key={entry.key} text={entry.text} />)}
            <span role="status" className={entries.length > 0 ? "text-foreground-muted" : ""}>{busy && <LoaderCircle aria-hidden="true" className="mr-2 inline size-4 animate-spin text-gold motion-reduce:animate-none" />}{message}</span></div>
        {/* A screen reader does not read the output by itself, so it is told the newest answer here. */}
        <div aria-live="polite" className="sr-only">{answered && <p key={answered.key}>{answered.command}: <AnswerText entry={answered} /></p>}</div>
        {!following && <button type="button" onClick={() => setFollowing(true)} className="absolute right-4 bottom-4 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-gold/40 bg-surface/95 px-3 py-1.5 text-xs font-medium text-gold shadow-lg hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold"><ArrowDown className="size-3.5" aria-hidden="true" />{t("console.latest")}</button>}
    </div>;
}

/** What the game printed, with the times at the start of its lines in gold. */
function PlainOutput({ text }: { text: string }) {
    const parts = useMemo(() => text.split(LINE_TIME).map((part, index) => index % 2 === 1 ? <span key={index} className="text-gold">{part}</span> : part), [text]);
    return <div>{parts}</div>;
}

type CommandEntry = Extract<TranscriptEntry, { kind: "command" }>;

/** What the game answered, or that it did not. */
function AnswerText({ entry }: { entry: CommandEntry }) {
    const { t } = useTranslations("server-v2");
    return entry.outcome === "UNKNOWN" ? t("command.noAnswer") : entry.text;
}

/** A typed command and the game's answer, boxed so that no other output can come between them. */
function Answer({ entry }: { entry: CommandEntry }) {
    return <div className="my-2 rounded-md border border-l-4 border-gold/30 border-l-gold bg-gold/[0.07] px-3 py-1.5">
        <p className="font-semibold text-gold">&gt; {entry.command}</p>
        <p className={entry.outcome === "DONE" ? "" : "text-red-200"}><AnswerText entry={entry} /></p>
    </div>;
}
