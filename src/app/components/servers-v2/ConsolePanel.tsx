"use client";

import { BookOpen, Cpu, Download, Ellipsis, FastForward, HardDrive, MemoryStick, Pause, Play, Save } from "lucide-react";
import { useRef, useState } from "react";
import type { V2GameSpeed } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { CommandBrowser } from "./CommandBrowser";
import { CommandField } from "./CommandField";
import { ConsoleOutput } from "./ConsoleOutput";
import { OperationNotice } from "./Notices";
import { PowerControls } from "./PowerControls";
import { SleepingConsole } from "./SleepingConsole";
import { actionCellClass, cellClass } from "./styles";
import { ActionNotice, ConsoleFrame, NotAvailableYet } from "./ui";
import { canStart, isAsleep, isReady, isRunning, type ServerView } from "./use-server";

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

    return <ConsoleFrame actions={<>
        {!canStart(view.state) && <button type="button" disabled={!ready || sending} onClick={() => send("save")} className={actionCellClass}><Save aria-hidden="true" className="size-4 shrink-0" />{t("console.save")}</button>}
        <PowerControls view={view} onStarted={onStarted} />
        <MoreMenu view={view} />
    </>}>
        <div className="flex flex-col items-start gap-2 border-b border-white/10 px-4 py-3 empty:hidden">
            <OperationNotice view={view} operations={["install", "update", "wake"]} />
            <ActionNotice view={view} place="power" />
        </div>
        <ConsoleOutput entries={live.entries} message={consoleMessage()} busy={connecting} />
        <div className="relative flex divide-x divide-white/15 border-t border-white/15">
            <button type="button" disabled={!ready} aria-expanded={browsing} aria-controls="command-browser" onClick={() => setBrowsing(!browsing)} className={cellClass}><BookOpen aria-hidden="true" className="size-4 shrink-0" /><span className="sr-only sm:not-sr-only">{t("browser.open")}</span></button>
            <CommandField ref={input} draft={draft} disabled={!ready} sending={sending} onDraft={setDraft} onSend={send} />
        </div>
        <p role={result?.error ? "alert" : "status"} className={`px-4 py-2 text-sm leading-6 break-words empty:hidden ${result?.error ? "text-red-300" : "text-foreground-muted"}`}>{result?.text}</p>
        {browsing && ready && <CommandBrowser id="command-browser" onSelect={(command) => { setDraft(command); setBrowsing(false); input.current?.focus(); }} />}
        <div className="flex flex-col border-t border-white/15 md:flex-row md:justify-between"><SpeedControls view={view} /><ResourceUsage /></div>
    </ConsoleFrame>;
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

    return <details ref={menu} className="absolute top-0 right-0 sm:relative"
        onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) currentTarget.open = false; }}
        onKeyDown={({ key, currentTarget }) => { if (key === "Escape") currentTarget.open = false; }}>
        <summary aria-label={t("power.more")} title={t("power.more")} className={`${cellClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><Ellipsis aria-hidden="true" className="size-4" /></summary>
        {/* Focusable, because Safari does not focus a clicked button and the menu would close before the click. */}
        <div tabIndex={-1} className="absolute top-full right-0 z-30 mt-px w-max border border-white/15 bg-surface-raised p-1 shadow-xl outline-none">
            <button type="button" disabled={!isReady(view.state)} onClick={update} className="flex min-h-10 w-full items-center gap-2 px-3 text-sm hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40"><Download aria-hidden="true" className="size-4" />{t("update.now")}</button>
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

    return <div className="flex flex-wrap items-center gap-x-4">
        <div role="group" aria-label={t("speed.label")} className="flex w-full divide-x divide-white/15 md:w-auto md:border-r md:border-white/15">{SPEEDS.map(({ speed, name, label, icon: Icon }) =>
            <button key={speed} type="button" disabled={!enabled} aria-label={label ? `${label} ${t(`speed.${name}`)}` : undefined} aria-pressed={status?.speed === speed} onClick={() => set(speed, t(`speed.${name}`))} className={`${cellClass} flex-1 md:flex-none`}>
                <Icon aria-hidden="true" className={`size-3.5 ${sending === speed ? "animate-pulse motion-reduce:animate-none" : ""}`} />{label ?? t(`speed.${name}`)}</button>)}
        </div>
        {status?.players === 0 && <p className="px-4 pb-2 text-xs leading-5 text-foreground-muted md:px-0 md:py-2">{t("speed.nobody")}</p>}
        {problem && <p role="alert" className="px-4 pb-2 text-xs leading-5 text-red-300 md:px-0 md:py-2">{problem}</p>}
    </div>;
}

/** The processor, memory and disk meters. */
function ResourceUsage() {
    const { t } = useTranslations("server-v2");
    const meters = [{ label: t("resources.cpu"), icon: Cpu }, { label: t("resources.memory"), icon: MemoryStick }, { label: t("resources.disk"), icon: HardDrive }];
    return <NotAvailableYet compact className="border-t border-white/15 md:border-t-0 md:border-l">
        <section aria-label={t("resources.label")} className="grid w-full grid-cols-3 divide-x divide-white/30 opacity-50">
            {meters.map(({ label, icon: Icon }) => <div key={label} className="flex min-h-12 items-center gap-2 px-3 sm:px-4"><Icon aria-hidden="true" className="hidden size-4 shrink-0 text-gold lg:block" /><span className="min-w-0 truncate font-label text-xs font-semibold tracking-[0.08em] uppercase">{label}</span><span className="ml-auto pl-2 text-sm">—</span></div>)}
        </section>
    </NotAvailableYet>;
}
