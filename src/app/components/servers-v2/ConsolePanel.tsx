"use client";

import { ArrowDown, BookOpen, Cpu, Download, Ellipsis, FastForward, HardDrive, LoaderCircle, MemoryStick, Pause, Play, Save, Terminal } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { V2GameSpeed } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { CommandBrowser, completeCommand } from "./CommandBrowser";
import { NEW_COMMAND, remember, step } from "./command-history";
import type { TranscriptEntry } from "./transcript";
import { OperationNotice } from "./Notices";
import { PowerControls } from "./PowerControls";
import { SleepingConsole } from "./SleepingConsole";
import { buttonClass, saveButtonClass, segmentedButtonClass, segmentedGroupClass, toolbarButtonClass } from "./styles";
import { ActionNotice, Card, NotAvailableYet } from "./ui";
import { canStart, isAsleep, isReady, isRunning, type ServerView } from "./use-server";

const MAXIMUM_COMMAND_CHARACTERS = 4_096;
/** Scroll distance from the end that still counts as reading the newest line. */
const END_TOLERANCE_PIXELS = 24;
/** A time at the start of a log line; splitting on it puts every time at an odd index. */
const LINE_TIME = /^(\[\d{1,2}:\d{2}[\d:.]*\])/mu;

/** The console tab: power, live output, the command field and the in-game controls. */
export function ConsolePanel({ view, onStarted }: { view: ServerView; onStarted: () => void }) {
    const { t } = useTranslations("server-v2");
    const { live } = view;
    const input = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState("");
    const [browsing, setBrowsing] = useState(false);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ error: boolean; text: string } | null>(null);
    const ready = live.consoleAttached;
    const answered = live.entries.findLast((entry) => entry.kind === "command");
    const connecting = live.state === "connecting" || live.state === "reconnecting" || (live.state === "open" && !ready && isRunning(view.state));

    /** Says why there is no output right now; empty while there is. */
    function consoleMessage() {
        if (live.state === "reconnecting" || live.state === "refused") return t(`console.${live.state}`);
        if (connecting) return t("console.connecting");
        if (ready) return live.entries.length > 0 ? "" : t("console.attached");
        return t(canStart(view.state) ? "console.stopped" : "console.unavailable");
    }

    /** Sends one command; a refused one comes back into the field, one lost with the connection does not, as it may have worked. */
    async function send(command: string) {
        if (sending) return;
        setResult(null);
        setSending(true);
        const { outcome } = await live.send({ type: "command", text: command });
        setSending(false);
        // The box in the output already shows what the game answered.
        if (outcome === "DONE" || outcome === "FAILED") return;
        setResult({ error: outcome !== "SENT", text: t(`command.${outcome}`, { command }) });
        if (outcome === "REFUSED") setDraft((current) => current || command);
    }

    if (isAsleep(view.state)) return <SleepingConsole view={view} onStarted={onStarted} />;

    return <Card headingId="console-heading" icon={Terminal} title={t("console.title")} flush actions={<>
        {!canStart(view.state) && <button type="button" disabled={!ready} onClick={() => send("save")} className={`${toolbarButtonClass} flex-1 sm:flex-none`}><Save aria-hidden="true" className="size-4 shrink-0" />{t("console.save")}</button>}
        <PowerControls view={view} onStarted={onStarted} />
        <MoreMenu view={view} />
    </>}>
        <div className="flex flex-col items-start gap-2 border-b border-white/10 px-5 py-3 empty:hidden">
            <OperationNotice view={view} operations={["install", "update", "wake"]} />
            <ActionNotice view={view} place="power" />
        </div>
        <Output entries={live.entries} message={consoleMessage()} busy={connecting} />
        <div className="border-t border-white/10 px-5 py-4">
            <div className="flex gap-2 sm:gap-3">
                <button type="button" disabled={!ready} aria-expanded={browsing} aria-controls="command-browser" onClick={() => setBrowsing(!browsing)} className={buttonClass}><BookOpen aria-hidden="true" className="size-4 shrink-0" /><span className="sr-only sm:not-sr-only">{t("browser.open")}</span></button>
                <CommandField ref={input} draft={draft} disabled={!ready} sending={sending} onDraft={setDraft} onSend={send} />
            </div>
            <p role={result?.error ? "alert" : "status"} className={`mt-2 text-sm leading-6 break-words empty:hidden ${result?.error ? "text-red-300" : "text-foreground-muted"}`}>{result?.text}</p>
            {/* A screen reader does not read the output by itself, so it is told the newest answer here. */}
            <div aria-live="polite" className="sr-only">{answered && <p key={answered.key}>{answered.command}: <AnswerText entry={answered} /></p>}</div>
            {browsing && ready && <CommandBrowser id="command-browser" onSelect={(command) => { setDraft(command); setBrowsing(false); input.current?.focus(); }} />}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-white/10 px-5 py-3"><SpeedControls view={view} /><ResourceUsage /></div>
    </Card>;
}

/** The menu of rarer server actions, beside the card's title on phones; leaving it or pressing Escape closes it. */
function MoreMenu({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const { server } = view.state;
    const menu = useRef<HTMLDetailsElement>(null);

    /** Confirms the interruption, then installs the newest version of the current channel. */
    function update() {
        menu.current!.open = false;
        if (window.confirm(t("update.confirm", { name: server.name }))) void view.operate("power", "update", { target_image_ref: server.release_channel });
    }

    return <details ref={menu} className="absolute top-2 right-5 sm:relative sm:top-0 sm:right-0"
        onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) currentTarget.open = false; }}
        onKeyDown={({ key, currentTarget }) => { if (key === "Escape") currentTarget.open = false; }}>
        <summary aria-label={t("power.more")} title={t("power.more")} className={`${toolbarButtonClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><Ellipsis aria-hidden="true" className="size-4" /></summary>
        {/* Focusable, because Safari does not focus a clicked button and the menu would close before the click. */}
        <div tabIndex={-1} className="absolute top-full right-0 z-30 mt-2 w-max rounded-md border border-white/15 bg-surface-raised p-1 shadow-xl outline-none">
            <button type="button" disabled={!isReady(view.state)} onClick={update} className="flex min-h-10 w-full items-center gap-2 rounded px-3 text-sm hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40"><Download aria-hidden="true" className="size-4" />{t("update.now")}</button>
        </div>
    </details>;
}

const SPEEDS: readonly { speed: V2GameSpeed; name: string; label?: string; icon: typeof Pause }[] = [
    { speed: "PAUSE", name: "pause", icon: Pause }, { speed: "PLAY_1X", name: "normal", label: "1×", icon: Play }, { speed: "PLAY_2X", name: "double", label: "2×", icon: FastForward },
];

/** The campaign speed buttons: the pressed one is the speed the game runs at, whoever set it. */
function SpeedControls({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const { status } = view.state;
    const [sending, setSending] = useState<V2GameSpeed | null>(null);
    const [problem, setProblem] = useState("");
    const enabled = status?.kind === "RUNNING" && view.live.consoleAttached;

    /** Asks for one speed; only a failure needs words, because a change shows on the buttons. */
    async function set(speed: V2GameSpeed, command: string) {
        // Disabling the buttons meanwhile would take the keyboard focus away.
        if (sending !== null) return;
        setSending(speed);
        setProblem("");
        const { outcome, output } = await view.live.send({ type: "set_speed", speed });
        setSending(null);
        if (outcome !== "DONE") setProblem(outcome === "FAILED" ? output : t(`command.${outcome}`, { command }));
    }

    return <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label={t("speed.label")} className={segmentedGroupClass}>{SPEEDS.map(({ speed, name, label, icon: Icon }) =>
            <button key={speed} type="button" disabled={!enabled} aria-label={label ? `${label} ${t(`speed.${name}`)}` : undefined} aria-pressed={status?.speed === speed} onClick={() => set(speed, t(`speed.${name}`))} className={segmentedButtonClass}>
                <Icon aria-hidden="true" className={`size-3.5 ${sending === speed ? "animate-pulse motion-reduce:animate-none" : ""}`} />{label ?? t(`speed.${name}`)}</button>)}
        </div>
        {status?.players === 0 && <p className="text-xs leading-5 text-foreground-muted">{t("speed.nobody")}</p>}
        {problem && <p role="alert" className="text-xs leading-5 text-red-300">{problem}</p>}
    </div>;
}

/** The processor, memory and disk meters. */
function ResourceUsage() {
    const { t } = useTranslations("server-v2");
    const meters = [{ label: t("resources.cpu"), icon: Cpu }, { label: t("resources.memory"), icon: MemoryStick }, { label: t("resources.disk"), icon: HardDrive }];
    return <NotAvailableYet compact className="min-w-0 flex-1 basis-72 sm:ml-auto sm:max-w-xl">
        <section aria-label={t("resources.label")} className="grid w-full grid-cols-2 gap-2 opacity-50 sm:grid-cols-[repeat(3,minmax(max-content,1fr))]">
            {meters.map(({ label, icon: Icon }) => <div key={label} className="flex min-h-10 items-center gap-2 rounded-md border border-white/15 bg-white/[0.03] px-3 py-2"><Icon aria-hidden="true" className="size-4 shrink-0 text-gold" /><span className="truncate text-xs font-medium">{label}</span><span className="ml-auto text-sm">—</span></div>)}
        </section>
    </NotAvailableYet>;
}

/** The live output, following the newest line unless the reader has scrolled back. */
function Output({ entries, message, busy }: { entries: readonly TranscriptEntry[]; message: string; /** The connection is being made. */ busy: boolean }) {
    const { t } = useTranslations("server-v2");
    const output = useRef<HTMLDivElement>(null);
    const [following, setFollowing] = useState(true);
    useLayoutEffect(() => {
        if (following && output.current) output.current.scrollTop = output.current.scrollHeight;
    }, [entries, following, message]);
    return <div className="relative">
        <div ref={output} role="region" tabIndex={0} aria-label={t("console.output")} onScroll={({ currentTarget: box }) => setFollowing(box.scrollHeight - box.scrollTop - box.clientHeight <= END_TOLERANCE_PIXELS)}
            className="h-64 overflow-auto bg-background p-4 font-mono text-[13px] leading-6 sm:px-5 sm:text-sm sm:leading-7 break-words whitespace-pre-wrap text-foreground outline-gold sm:h-[min(44vh,28rem)] sm:min-h-64">
            {entries.map((entry) => entry.kind === "command" ? <Answer key={entry.key} entry={entry} /> : <PlainOutput key={entry.key} text={entry.text} />)}
            <span role="status" className={entries.length > 0 ? "text-foreground-muted" : ""}>{busy && <LoaderCircle aria-hidden="true" className="mr-2 inline size-4 animate-spin text-gold motion-reduce:animate-none" />}{message}</span></div>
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

/** The command field: Up and Down recall sent commands, Tab accepts the suggested name. While `disabled` it still takes text, so a short reconnect interrupts nobody. */
function CommandField({ ref, draft, disabled, sending, onDraft, onSend }: {
    ref: React.Ref<HTMLInputElement>; draft: string; disabled: boolean; sending: boolean; onDraft: (draft: string) => void; onSend: (command: string) => void;
}) {
    const { t } = useTranslations("server-v2");
    const id = useId();
    const [history, setHistory] = useState<string[]>([]);
    const [cursor, setCursor] = useState(NEW_COMMAND);
    const [focused, setFocused] = useState(false);
    const completion = !disabled && focused ? completeCommand(draft) : "";

    /** Sends the typed command and remembers it. */
    function submit(event: FormEvent) {
        event.preventDefault();
        const command = draft.trim();
        if (disabled || sending || !command) return;
        setHistory((entries) => remember(entries, command));
        setCursor(NEW_COMMAND);
        onDraft("");
        onSend(command);
    }

    /** Handles the field's shortcuts and leaves every other key alone. */
    function handleKey(event: KeyboardEvent<HTMLInputElement>) {
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (event.key === "Tab" && completion) {
            event.preventDefault();
            onDraft(draft + completion);
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const recalled = step(history, cursor, draft, event.key === "ArrowUp" ? "older" : "newer");
        if (recalled === null) return;
        event.preventDefault();
        setCursor(recalled.cursor);
        onDraft(recalled.command);
    }

    return <form onSubmit={submit} className="flex min-w-0 flex-1 gap-2 sm:gap-3">
        <label htmlFor={id} className="sr-only">{t("command.label")}</label>
        <div className="relative min-w-0 flex-1">
            <input ref={ref} id={id} value={draft} maxLength={MAXIMUM_COMMAND_CHARACTERS} autoComplete="off" spellCheck={false} placeholder="coop.…"
                onChange={(event) => { onDraft(event.target.value); setCursor(NEW_COMMAND); }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={handleKey}
                className="min-h-11 w-full rounded-md border border-white/15 bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-gold focus:ring-1 focus:ring-gold" />
            {completion && <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden border border-transparent px-3 py-2.5 font-mono text-sm whitespace-pre"><span className="invisible">{draft}</span><span className="text-foreground-muted">{completion}</span></div>}
        </div>
        <button type="submit" disabled={disabled || sending || !draft.trim()} className={`${saveButtonClass} shrink-0 sm:px-5`}>
            {sending && <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{t(sending ? "command.sending" : "command.send")}</button>
    </form>;
}
