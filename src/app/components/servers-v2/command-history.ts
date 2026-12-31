const LIMIT = 50;

/** Where the command field is in its history: null while typing a new command, which `draft` then keeps. */
export type HistoryCursor = { index: number | null; draft: string };
export const NEW_COMMAND: HistoryCursor = { index: null, draft: "" };

/** Adds a sent command as the newest entry, skipping an immediate repeat and dropping the oldest past the limit. */
export function remember(history: readonly string[], command: string): string[] {
    return history.at(-1) === command ? [...history] : [...history, command].slice(-LIMIT);
}

/** Moves through history like a terminal; null when the key should keep its normal behaviour. */
export function step(history: readonly string[], cursor: HistoryCursor, draft: string, direction: "older" | "newer"): { cursor: HistoryCursor; command: string } | null {
    if (direction === "older") {
        if (history.length === 0) return null;
        const index = cursor.index === null ? history.length - 1 : Math.max(0, cursor.index - 1);
        return { cursor: { index, draft: cursor.index === null ? draft : cursor.draft }, command: history[index] };
    }
    if (cursor.index === null) return null;
    const index = cursor.index + 1;
    return index < history.length ? { cursor: { ...cursor, index }, command: history[index] } : { cursor: NEW_COMMAND, command: cursor.draft };
}
