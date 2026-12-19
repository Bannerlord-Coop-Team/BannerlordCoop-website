"use client";

import { ArrowDown, Cpu, FastForward, LoaderCircle, MemoryStick, Pause, Play, Save, Terminal } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { CommandBrowser, completeCommand } from "./CommandBrowser";
import { NEW_COMMAND, remember, step } from "./command-history";
import { requestV2 } from "./client";
import { OperationNotice } from "./Notices";
import { PowerControls } from "./PowerControls";
import { segmentedButtonClass, segmentedGroupClass, toolbarButtonClass } from "./styles";
import { ActionNotice, NotAvailableYet } from "./ui";
import { useConsole } from "./use-console";
import { hasConsole, type ServerView } from "./use-server";

const MAXIMUM_COMMAND_CHARACTERS = 4_096;
/** Scroll distance from the end that still counts as reading the newest line. */
const END_TOLERANCE_PIXELS = 24;

/** The console tab: power, in-game controls, live output and the command field. */
export function ConsolePanel({ view, onStarted }: { view: ServerView; onStarted: () => void }) {
    const { t } = useTranslations("server-v2");
    const { server, status } = view.state;
    const open = hasConsole(view.state);
    const { state, text } = useConsole(server.server_guid, open);
    const input = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ error: boolean; text: string } | null>(null);
    const ready = open && state === "attached";

    /** Says why there is no output right now; empty while the console is connected. */
    function consoleMessage() {
        if (status?.kind === "OFFLOADED") return t("console.sleeping");
        if (status?.active_operation === "wake") return t("console.waking");
        if (!open) return t("console.unavailable");
        return state === "attached" && text ? "" : t(`console.${state}`);
    }

    /** Sends one command; a refused one comes back into the field. */
    async function send(command: string) {
        setResult(null);
        setSending(true);
        const reply = await requestV2(server.server_guid, "console", "POST", command);
        setSending(false);
        if (reply.ok) return setResult({ error: false, text: t("command.sent", { command }) });
        setResult({ error: true, text: `${command}: ${t(`error.${reply.code}`)}` });
        setDraft((current) => current || command);
    }

    return <div className="space-y-3">
        <section aria-labelledby="console-heading" className="min-w-0 overflow-hidden rounded-lg border border-white/10 bg-surface">
            <div className="flex flex-wrap items-center gap-3 p-3 sm:px-4">
                <h2 id="console-heading" className="mr-auto flex items-center gap-2 text-sm font-semibold"><Terminal className="size-4 text-gold" aria-hidden="true" />{t("console.title")}</h2>
                <div className="w-full sm:w-auto"><PowerControls view={view} onStarted={onStarted} /></div>
            </div>
            <div className="border-y border-white/10 bg-white/[0.02]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:px-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <SpeedControls />
                        <button type="button" disabled={!ready || sending} onClick={() => send("save")} className={toolbarButtonClass}><Save aria-hidden="true" className="size-3.5" />{t("console.save")}</button>
                    </div>
                    <ResourceUsage />
                </div>
                <div className="flex flex-col items-start gap-2 px-3 pb-3 empty:hidden sm:px-4">
                    <OperationNotice view={view} operations={["wake", "update"]} />
                    <ActionNotice view={view} place="power" />
                </div>
            </div>
            <Output text={text} message={consoleMessage()} />
            <div className="border-t border-white/10 px-5 py-4">
                <CommandField ref={input} draft={draft} disabled={!ready} sending={sending} onDraft={setDraft} onSend={send} />
                <p role={result?.error ? "alert" : "status"} className={`mt-2 text-sm leading-6 break-words empty:hidden ${result?.error ? "text-red-300" : "text-foreground-muted"}`}>{result?.text}</p>
            </div>
        </section>
        <CommandBrowser disabled={!ready} onSelect={(command) => { setDraft(command); input.current?.focus(); }} />
    </div>;
}

/** The campaign speed buttons. */
function SpeedControls() {
    const { t } = useTranslations("server-v2");
    return <NotAvailableYet compact>
        <div role="group" aria-label={t("speed.label")} className={segmentedGroupClass}>
            <button type="button" aria-label={t("speed.pause")} className={segmentedButtonClass}><Pause aria-hidden="true" className="size-3.5" />{t("speed.pause")}</button>
            <button type="button" aria-label={t("speed.normal")} className={segmentedButtonClass}><Play aria-hidden="true" className="size-3.5" />1×</button>
            <button type="button" aria-label={t("speed.double")} className={segmentedButtonClass}><FastForward aria-hidden="true" className="size-3.5" />2×</button>
        </div>
    </NotAvailableYet>;
}

/** The processor and memory meters. */
function ResourceUsage() {
    const { t } = useTranslations("server-v2");
    return <NotAvailableYet compact className="min-w-0 flex-1 basis-72 sm:ml-auto sm:max-w-md">
        <section aria-label={t("resources.label")} className="grid w-full grid-cols-2 gap-2 opacity-50">
            {[{ label: t("resources.cpu"), icon: Cpu }, { label: t("resources.memory"), icon: MemoryStick }].map(({ label, icon: Icon }) =>
                <div key={label} className="flex min-h-11 items-center gap-2 rounded-md border border-white/15 bg-white/[0.03] px-3 py-2"><Icon aria-hidden="true" className="size-4 shrink-0 text-gold" /><span className="truncate text-xs font-medium">{label}</span><span className="ml-auto text-sm">—</span></div>)}
        </section>
    </NotAvailableYet>;
}

/** The live output, following the newest line unless the reader has scrolled back. */
function Output({ text, message }: { text: string; message: string }) {
    const { t } = useTranslations("server-v2");
    const output = useRef<HTMLPreElement>(null);
    const [following, setFollowing] = useState(true);
    useLayoutEffect(() => {
        if (following && output.current) output.current.scrollTop = output.current.scrollHeight;
    }, [following, message, text]);
    return <div className="relative">
        <pre ref={output} tabIndex={0} aria-label={t("console.output")} onScroll={({ currentTarget: pre }) => setFollowing(pre.scrollHeight - pre.scrollTop - pre.clientHeight <= END_TOLERANCE_PIXELS)}
            className="h-64 overflow-auto bg-background p-4 font-mono text-[13px] leading-6 break-words whitespace-pre-wrap text-foreground outline-gold sm:h-[min(44vh,28rem)] sm:min-h-64">{text}<span role="status" className={text ? "text-foreground-muted" : ""}>{message}</span></pre>
        {!following && <button type="button" onClick={() => setFollowing(true)} className="absolute right-4 bottom-4 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-gold/40 bg-surface/95 px-3 py-1.5 text-xs font-medium text-gold shadow-lg hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold"><ArrowDown className="size-3.5" aria-hidden="true" />{t("console.latest")}</button>}
    </div>;
}

/** The command field: Up and Down recall sent commands, Tab accepts the suggested name. */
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

    return <form onSubmit={submit} className="flex gap-2">
        <label htmlFor={id} className="sr-only">{t("command.label")}</label>
        <div className="relative min-w-0 flex-1">
            <input ref={ref} id={id} value={draft} disabled={disabled} maxLength={MAXIMUM_COMMAND_CHARACTERS} autoComplete="off" spellCheck={false} placeholder="coop.…"
                onChange={(event) => { onDraft(event.target.value); setCursor(NEW_COMMAND); }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={handleKey}
                className="min-h-11 w-full rounded-md border border-white/15 bg-background px-3 py-2.5 font-mono text-sm outline-none focus:border-gold focus:ring-1 focus:ring-gold disabled:opacity-40" />
            {completion && <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden border border-transparent px-3 py-2.5 font-mono text-sm whitespace-pre"><span className="invisible">{draft}</span><span className="text-foreground-muted">{completion}</span></div>}
        </div>
        <button type="submit" disabled={disabled || sending || !draft.trim()} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-gold/40 bg-gold/10 px-4 py-2 text-sm text-gold focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40">
            {sending && <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{t(sending ? "command.sending" : "command.send")}</button>
    </form>;
}
