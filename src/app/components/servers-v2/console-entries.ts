import type { V2CommandOutcome, V2ServerMessage } from "@/app/lib/control-plane-v2/contract";

const MAXIMUM_CHARACTERS = 128 * 1_024;

/** One thing the console shows: a stretch of plain output, or a typed command together with the game's answer. */
export type ConsoleEntry =
    | { key: number; kind: "output"; text: string }
    | { key: number; kind: "command"; id: string; command: string; text: string; outcome: V2CommandOutcome };

type CommandResult = Extract<V2ServerMessage, { type: "command_result" }>;

/** Adds plain output, which joins the stretch before it. */
export function addOutput(entries: readonly ConsoleEntry[], text: string): ConsoleEntry[] {
    const last = entries.at(-1);
    if (last?.kind === "output") return dropOldest([...entries.slice(0, -1), { ...last, text: last.text + text }]);
    return dropOldest([...entries, { key: nextKey(last), kind: "output", text }]);
}

/** Adds the answer to a typed command; the later parts of a long one join the box of the first. */
export function addAnswer(entries: readonly ConsoleEntry[], { id, command, output, outcome }: CommandResult): ConsoleEntry[] {
    const text = output ?? "";
    if (entries.some((entry) => entry.kind === "command" && entry.id === id)) {
        return dropOldest(entries.map((entry) => entry.kind === "command" && entry.id === id ? { ...entry, text: entry.text + text } : entry));
    }
    return dropOldest([...entries, { key: nextKey(entries.at(-1)), kind: "command", id, command: command ?? "", text, outcome }]);
}

/** A key no entry has had before. */
function nextKey(last: ConsoleEntry | undefined): number {
    return (last?.key ?? 0) + 1;
}

/** Drops the oldest lines past the limit, so a page left open does not grow forever. */
function dropOldest(entries: ConsoleEntry[]): ConsoleEntry[] {
    let excess = entries.reduce((characters, { text }) => characters + text.length, 0) - MAXIMUM_CHARACTERS;
    while (excess > 0) {
        const [first, ...rest] = entries;
        if (first.text.length > excess) return [{ ...first, text: first.text.slice(first.text.indexOf("\n", excess) + 1) }, ...rest];
        excess -= first.text.length;
        entries = rest;
    }
    return entries;
}
