"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { NEW_COMMAND, remember, step } from "./command-history";
import { namedCommand, suggestCommands, useCommands, type GameCommand } from "./commands";
import { cellClass, filledCellClass } from "./styles";

const MAXIMUM_COMMAND_CHARACTERS = 4_096;

/** The command field, which suggests commands while one is typed and recalls sent ones with Up and Down.
 * While `disabled` it still takes text, so a short reconnect interrupts nobody. */
export function CommandField({ ref, draft, disabled, sending, onDraft, onSend }: {
    ref: React.RefObject<HTMLInputElement | null>; draft: string; disabled: boolean; sending: boolean; onDraft: (draft: string) => void; onSend: (command: string) => void;
}) {
    const { t } = useTranslations("server-v2");
    const id = useId();
    const commands = useCommands();
    const [history, setHistory] = useState<string[]>([]);
    const [cursor, setCursor] = useState(NEW_COMMAND);
    const [focused, setFocused] = useState(false);
    /** Whether the draft is being typed, rather than recalled or dismissed with Escape. */
    const [typing, setTyping] = useState(false);
    const [chosen, setChosen] = useState<number | null>(null);
    const helping = typing && focused && !disabled;
    const named = namedCommand(commands, draft);
    const typingArguments = named !== undefined && /\s/u.test(draft.trimStart());
    const suggestions = helping && !typingArguments ? suggestCommands(commands, draft).filter((command) => command !== named) : [];
    const next = suggestions.at(chosen ?? 0);
    const completion = next?.name.startsWith(draft) ? next.name.slice(draft.length) : "";

    /** Puts a suggestion into the field, ready for its arguments. */
    function take({ name, usage }: GameCommand) {
        onDraft(usage === name ? name : `${name} `);
        setChosen(null);
    }

    /** Sends the typed command and remembers it. */
    function submit(event: FormEvent) {
        event.preventDefault();
        const command = draft.trim();
        if (disabled || sending || !command) return;
        setHistory((entries) => remember(entries, command));
        setCursor(NEW_COMMAND);
        setTyping(false);
        onDraft("");
        onSend(command);
    }

    /** Moves the choice by one; above the first suggestion is the field itself. */
    function choose(direction: 1 | -1) {
        const index = (chosen ?? -1) + direction;
        setChosen(index < 0 ? null : Math.min(index, suggestions.length - 1));
    }

    /** Handles the field's shortcuts and leaves every other key alone. */
    function handleKey(event: KeyboardEvent<HTMLInputElement>) {
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (event.key === "Escape") return setTyping(false);
        // Without a choice Enter sends what was typed, so the list never changes a command behind the writer's back.
        if (next && (event.key === "Tab" || (event.key === "Enter" && chosen !== null))) {
            event.preventDefault();
            return take(next);
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        if (next && (event.key === "ArrowDown" || chosen !== null)) {
            event.preventDefault();
            return choose(event.key === "ArrowDown" ? 1 : -1);
        }
        const recalled = step(history, cursor, draft, event.key === "ArrowUp" ? "older" : "newer");
        if (recalled === null) return;
        event.preventDefault();
        setCursor(recalled.cursor);
        setTyping(false);
        onDraft(recalled.command);
    }

    return <form onSubmit={submit} className="flex min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{t("command.label")}</label>
        {next && <Suggestions id={`${id}-list`} commands={suggestions} chosen={chosen} onTake={take} />}
        {helping && !next && named && <div id={`${id}-usage`} className="absolute inset-x-0 bottom-full z-20 border-t border-white/20 bg-surface-raised px-4 py-2.5 text-sm"><CommandSummary command={named} /></div>}
        <div className="relative min-w-0 flex-1 bg-background focus-within:shadow-[inset_0_-2px_0_var(--color-gold)]">
            <span aria-hidden="true" className="absolute top-3 left-4 font-mono text-sm leading-6 text-gold">&gt;</span>
            <input ref={ref} id={id} value={draft} maxLength={MAXIMUM_COMMAND_CHARACTERS} autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="coop.…"
                role="combobox" aria-autocomplete="list" aria-expanded={next !== undefined} aria-controls={`${id}-list`} aria-activedescendant={next && chosen !== null ? `${id}-list-${chosen}` : undefined} aria-describedby={`${id}-usage`}
                onChange={(event) => { onDraft(event.target.value); setCursor(NEW_COMMAND); setTyping(true); setChosen(null); }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={handleKey}
                className="h-12 w-full bg-transparent py-3 pr-3 pl-9 font-mono text-sm leading-6 outline-none" />
            {completion && <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden py-3 pr-3 pl-9 font-mono text-sm leading-6 whitespace-pre"><span className="invisible">{draft}</span><span className="text-foreground-dim">{completion}</span></div>}
        </div>
        <button type="submit" disabled={disabled || sending || !draft.trim()} className={`${cellClass} ${filledCellClass} sm:px-7`}>
            {sending && <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{t(sending ? "command.sending" : "command.send")}</button>
    </form>;
}

/** The suggestions above the field, keeping the chosen one in sight. */
function Suggestions({ id, commands, chosen, onTake }: { id: string; commands: readonly GameCommand[]; chosen: number | null; onTake: (command: GameCommand) => void }) {
    const { t } = useTranslations("server-v2");
    const list = useRef<HTMLUListElement>(null);
    useEffect(() => {
        const option = list.current!.children[chosen ?? 0] as HTMLElement;
        const { scrollTop, clientHeight } = list.current!;
        // Scrolls only the list; scrollIntoView could move the page as well.
        if (option.offsetTop < scrollTop) list.current!.scrollTop = option.offsetTop;
        if (option.offsetTop + option.offsetHeight > scrollTop + clientHeight) list.current!.scrollTop = option.offsetTop + option.offsetHeight - clientHeight;
    }, [chosen, commands.length]);
    return <ul ref={list} id={id} role="listbox" aria-label={t("browser.label")} className="absolute inset-x-0 bottom-full z-20 max-h-60 overflow-y-auto overscroll-contain border-t border-white/20 bg-surface-raised text-sm">
        {/* Pressing the mouse would take the focus from the field, which closes the list before the click. */}
        {commands.map((command, index) => <li key={command.name} id={`${id}-${index}`} role="option" aria-selected={index === chosen} onMouseDown={(event) => event.preventDefault()} onClick={() => onTake(command)}
            className="cursor-pointer px-4 py-2 hover:bg-white/5 aria-selected:bg-gold/15"><CommandSummary command={command} /></li>)}
    </ul>;
}

/** One command with its arguments and what it does. */
function CommandSummary({ command: { name, usage, description } }: { command: GameCommand }) {
    return <span className="flex flex-col gap-x-6 lg:flex-row lg:items-baseline lg:justify-between">
        <code className="[overflow-wrap:anywhere]">{name}<span className="text-gold">{usage.slice(name.length)}</span></code>
        <span className="text-[13px] leading-5 text-foreground-muted lg:max-w-[45%] lg:shrink-0 lg:truncate">{description}</span>
    </span>;
}
