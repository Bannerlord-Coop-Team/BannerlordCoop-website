import data from "@/app/cheats/commands.json";
import { isPublishedCheat } from "@/app/cheats/debugOnly";
import { idLookupOutputs } from "@/app/cheats/idLookups";
import { translateCheat } from "@/app/cheats/translation";
import { useTranslations } from "@/app/lib/localization/client";

/** The commands a server's console takes. */
const COMMANDS = data.commands.filter((command) => command.side !== "client" && isPublishedCheat(command));

export type GameCommand = { name: string; /** The name with its arguments. */ usage: string; description: string; category: string; inspect: boolean; returns?: readonly string[] };

/** Every console command, described in the reader's language. */
export function useCommands(): GameCommand[] {
    const { t } = useTranslations("cheats");
    return COMMANDS.map(({ command, usage, summary, category, kind }) => ({
        name: command,
        usage,
        description: translateCheat(t, `command.${command}.summary`, summary),
        category: translateCheat(t, `category.${category.toLowerCase().replaceAll(" ", "_")}`, category),
        inspect: kind === "inspect",
        returns: idLookupOutputs[command],
    }));
}

/** The command a draft already names in full, whose arguments are typed next. */
export function namedCommand(commands: readonly GameCommand[], draft: string): GameCommand | undefined {
    const [name] = draft.trimStart().split(/\s/u, 1);
    return commands.find((command) => command.name === name);
}

/** The commands whose names contain every typed word, best first: those that start with the draft, then those with parts that start like the words. */
export function suggestCommands(commands: readonly GameCommand[], draft: string): GameCommand[] {
    const words = draft.toLowerCase().split(/\s+/u).filter(Boolean);
    if (words.length === 0) return [];
    const startsPart = (name: string, word: string) => name.split(/[._]/u).some((part) => part.startsWith(word));
    const rank = ({ name }: GameCommand) => name.startsWith(words[0]) ? 0 : words.every((word) => startsPart(name, word)) ? 1 : 2;
    return commands.filter(({ name }) => words.every((word) => name.includes(word)))
        .sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : 1));
}
