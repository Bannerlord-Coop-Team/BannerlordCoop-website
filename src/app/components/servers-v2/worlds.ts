import type { V2File } from "@/app/lib/control-plane-v2/contract";

export type World = { name: string; files: V2File[] };
/** An earlier save of a world the game kept; `saveName` is what the API calls it until the game saves again. */
export type Autosave = { saveName: string; world: string; savedAt: string; day: number | null };

const SAVE_EXTENSION = ".sav";
/** At each save the game keeps the two before it, as `<world>.backup1` and `<world>.backup2`. */
const AUTOSAVE = /^(.+)\.backup[12]$/u;

/** What the API calls the save a file belongs to. */
function saveOf(file: V2File): string {
    return file.file_name.replace(/\.[^.]+$/u, "");
}

/** Groups the save files the API lists into worlds, each with its autosaves. */
export function groupWorlds(files: readonly V2File[]): World[] {
    const worlds = new Map<string, V2File[]>();
    for (const file of files) {
        const save = saveOf(file);
        const name = AUTOSAVE.exec(save)?.[1] ?? save;
        worlds.set(name, [...worlds.get(name) ?? [], file]);
    }
    return [...worlds].map(([name, grouped]) => ({ name, files: grouped }));
}

/** Whether the world itself is there, not only autosaves or a session of it. */
export function hasSave({ name, files }: World): boolean {
    return files.some((file) => file.file_name === name + SAVE_EXTENSION);
}

/** Whether the server plays this world itself, not one of its autosaves, from its next start. */
export function isSelected({ name, files }: World): boolean {
    return files.some((file) => file.selected && saveOf(file) === name);
}

/** The autosaves of every world, newest first. */
export function listAutosaves(files: readonly V2File[]): Autosave[] {
    return files.flatMap(({ file_name, saved_at, campaign_day }) => {
        // Only a .sav has a time, so what follows sees no other file.
        if (saved_at === null) return [];
        const saveName = file_name.slice(0, -SAVE_EXTENSION.length);
        const world = AUTOSAVE.exec(saveName)?.[1];
        return world ? [{ saveName, world, savedAt: saved_at, day: campaign_day }] : [];
    }).sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}
