import type { V2File } from "@/app/lib/control-plane-v2/contract";

export type World = { name: string; files: V2File[] };
/** An earlier save of a world the game kept; `saveName` is what the API calls it until the game saves again. */
export type Autosave = { saveName: string; world: string; savedAt: string; day: number | null };

const WORLD = ".sav";
/** At each save the game keeps the two before it, as `<world>.backup1` and `<world>.backup2`. */
const AUTOSAVE = /^(.+)\.backup[12]$/u;

/** Groups the save files the API lists into worlds, each with its autosaves. */
export function groupWorlds(files: readonly V2File[]): World[] {
    const worlds = new Map<string, V2File[]>();
    for (const file of files) {
        const save = file.file_name.replace(/\.[^.]+$/u, "");
        const name = AUTOSAVE.exec(save)?.[1] ?? save;
        worlds.set(name, [...worlds.get(name) ?? [], file]);
    }
    return [...worlds].map(([name, grouped]) => ({ name, files: grouped }));
}

/** Whether the world itself is there, not only autosaves or a session of it. */
export function isWhole({ name, files }: World): boolean {
    return files.some((file) => file.file_name === name + WORLD);
}

/** Whether the server plays this world from its next start. */
export function isSelected(world: World): boolean {
    return world.files.some((file) => file.selected);
}

/** The autosaves of every world, newest first. */
export function listAutosaves(files: readonly V2File[]): Autosave[] {
    return files.flatMap(({ file_name, saved_at, campaign_day }) => {
        // Only a world itself has a time.
        if (saved_at === null) return [];
        const saveName = file_name.slice(0, -WORLD.length);
        const world = AUTOSAVE.exec(saveName)?.[1];
        return world ? [{ saveName, world, savedAt: saved_at, day: campaign_day }] : [];
    }).sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}
