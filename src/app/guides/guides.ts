/** One guide section: how many steps its dictionary holds and whether they are done in order. */
export type GuideSection = { steps: number; ordered: boolean };

/** One guide; its prose lives in the `guides` dictionary under `guide.<id>.*`. */
export type Guide = { id: string; sections: readonly GuideSection[] };

/** A section of steps the reader follows in order. */
const steps = (count: number): GuideSection => ({ steps: count, ordered: true });
/** A section of independent tips, in no particular order. */
const notes = (count: number): GuideSection => ({ steps: count, ordered: false });

/** The guides in reading order, from installing the server to fixing problems. */
export const guides: readonly Guide[] = [
    { id: "install", sections: [notes(3), steps(2), notes(1), notes(3)] },
    { id: "start", sections: [steps(3), steps(4)] },
    { id: "invite", sections: [notes(3), steps(4), notes(3)] },
    { id: "saves", sections: [notes(3), notes(4), notes(1)] },
    { id: "mods", sections: [steps(5), notes(4), notes(1), notes(1)] },
    { id: "rules", sections: [steps(3), notes(3), notes(2), notes(1)] },
    { id: "settings", sections: [notes(4), notes(3)] },
    { id: "run", sections: [notes(2), notes(3), notes(3)] },
    { id: "problems", sections: [notes(3), notes(3), notes(2)] },
];

/** Links a guide step can place with a `{slot}` token, each labelled by `links.<slot>`. */
export const guideLinks = {
    download: { href: "/download/server", external: false },
    sevenZip: { href: "https://www.7-zip.org/", external: true },
    hosting: { href: "/hosting", external: false },
    cheats: { href: "/cheats", external: false },
    coodsz: { href: "https://github.com/Coodsz/Coodsz-Coop-and-Friends", external: true },
    discord: { href: "https://discord.gg/bannerlordcoop", external: true },
} as const;

/** Resolves a guide's dictionary keys: title, summary, and each section's heading and step keys. */
export function guideKeys(guide: Guide) {
    const key = (rest: string) => `guide.${guide.id}.${rest}`;
    return {
        title: key("title"),
        summary: key("summary"),
        sections: guide.sections.map((section, index) => ({
            heading: key(`s${index + 1}`),
            ordered: section.ordered,
            steps: Array.from({ length: section.steps }, (_, step) => key(`s${index + 1}.${step + 1}`)),
        })),
    };
}
