import type { V2CommandOutcome, V2ServerMessage } from "@/app/lib/control-plane-v2/contract";

const MAXIMUM_CHARACTERS = 128 * 1_024;

/** One thing the console shows: a stretch of plain output, or a typed command together with the game's answer. */
export type TranscriptEntry =
    | { key: number; kind: "output"; text: string }
    | { key: number; kind: "command"; id: string; command: string; text: string; outcome: V2CommandOutcome };

type CommandResult = Extract<V2ServerMessage, { type: "command_result" }>;

/** Adds plain output, which joins the stretch before it. */
export function addOutput(entries: readonly TranscriptEntry[], text: string): TranscriptEntry[] {
    const last = entries.at(-1);
    if (last?.kind === "output") return dropOldest([...entries.slice(0, -1), { ...last, text: last.text + text }]);
    return dropOldest([...entries, { key: nextKey(last), kind: "output", text }]);
}

/** Adds the answer to a typed command; the later parts of a long one join the box of the first. A button's answer has no command and is not shown. */
export function addAnswer(entries: readonly TranscriptEntry[], { id, command, output, outcome }: CommandResult): readonly TranscriptEntry[] {
    if (command === null) return entries;
    const text = output ?? "";
    const earlier = entries.find((entry) => entry.kind === "command" && entry.id === id);
    if (earlier) return dropOldest(entries.map((entry) => entry === earlier ? { ...earlier, text: earlier.text + text } : entry));
    return dropOldest([...entries, { key: nextKey(entries.at(-1)), kind: "command", id, command, text, outcome }]);
}

/** A key no entry has had before. */
function nextKey(last: TranscriptEntry | undefined): number {
    return (last?.key ?? 0) + 1;
}

/** Drops the oldest lines past the limit, so a page left open does not grow forever. */
function dropOldest(entries: TranscriptEntry[]): TranscriptEntry[] {
    let kept = entries;
    let excess = entries.reduce((characters, { text }) => characters + text.length, 0) - MAXIMUM_CHARACTERS;
    while (excess > 0) {
        const [first, ...rest] = kept;
        if (first.text.length > excess) {
            // Without a later line end this is 0, and the one unfinished line stays whole.
            const nextLine = first.text.indexOf("\n", excess) + 1;
            return [{ ...first, text: first.text.slice(nextLine) }, ...rest];
        }
        excess -= first.text.length;
        kept = rest;
    }
    return kept;
}
