import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import type { V2_CONFIG_FILES } from "@/app/lib/control-plane-v2/contract";

export type ConfigFileName = (typeof V2_CONFIG_FILES)[number];
export type ConfigTexts = Record<ConfigFileName, string>;

/** What the game takes for a setting, and what it uses when its file does not have it; without an `initial`, that depends on the campaign and the mod. */
type Kind =
    | { type: "switch"; initial?: boolean }
    | { type: "choice"; initial?: string; choices: readonly string[]; /** How the game names them, where it is not by their value. */ names?: readonly string[] }
    | { type: "number"; initial: number; whole: boolean; min: number; max: number };
export type GameSetting = Kind & { key: string; file: ConfigFileName; /** The object that holds it; null at the top of the file. */ section: "difficulty" | "modOptions" | null };

const on: Kind = { type: "switch", initial: true };
const off: Kind = { type: "switch", initial: false };
const onOrOff: Kind = { type: "switch" };
const level: Kind = { type: "choice", choices: ["VeryEasy", "Easy", "Realistic"] };
const namedLevel: Kind = { ...level, names: ["Normal", "Veteran", "Challenging"] };
/** The largest whole number the game can read. */
const LARGEST_WHOLE = 2_147_483_647;
const whole = (initial: number, min = 0, max = LARGEST_WHOLE): Kind => ({ type: "number", initial, whole: true, min, max });
const multiplier = (initial: number): Kind => ({ type: "number", initial, whole: false, min: 0, max: Number.MAX_VALUE });

/** The settings of one group, which all live in one file. */
const inside = (file: ConfigFileName, section: GameSetting["section"], settings: Record<string, Kind>): { file: ConfigFileName; settings: GameSetting[] } =>
    ({ file, settings: Object.entries(settings).map(([key, kind]) => ({ ...kind, key, file, section })) });

/**
 * The settings of the dedicated server and the Coop mod that the form shows; its files hold more, which stay as they are.
 * Copied from ServerConfigData.cs (BannerlordCoop.DedicatedServer) and ModConfigData.cs (BannerlordCoop): change them here when they change there.
 */
export const SETTING_GROUPS = [
    { id: "server", ...inside("server-config.json", null, { autosaveMinutes: whole(5), traceTick: off, tracePublish: off, traceBandits: off }) },
    {
        id: "difficulty",
        ...inside("mod-config.json", "difficulty", {
            playerReceivedDamage: level, playerTroopsReceivedDamage: level, combatAIDifficulty: namedLevel, recruitmentDifficulty: level, playerMapMovementSpeed: level,
            stealthAndDisguiseDifficulty: namedLevel, persuasionSuccessChance: level, clanMemberDeathChance: level, battleDeath: level, birthAndDeath: onOrOff, autoAllocateClanMemberPerks: onOrOff,
        }),
    },
    {
        id: "gameplay",
        ...inside("mod-config.json", "modOptions", {
            battleSize: whole(1_000, 200, 1_000),
            goldFoodInfluenceChangeInBattles: { type: "choice", initial: "Disabled", choices: ["Disabled", "OneDayMax", "Enabled"] },
            playerBattleAiJoinWindowHours: whole(6), wandererLimit: whole(32), playerKingdomClanTierRequired: whole(4, 0, 6),
            smithingStaminaRecoveryMultiplier: multiplier(0.6), maximumLootersMultiplier: multiplier(1), looterPartySizeMultiplier: multiplier(1),
            lordDefectionRetries: { type: "choice", initial: "Vanilla", choices: ["Vanilla", "NeverExpire", "AlwaysRetry"] },
            fastForwardEnabled: on, autoPauseEnabled: on, mapClickChangesTime: on, clientsCanUseCheats: off, goldFoodInfluenceChangeInSettlements: off,
            goldFoodInfluenceChangeForDisconnectedPlayers: off, blockAiWarDeclarationsOnOfflinePlayers: off, speedLimitWhilePlayersInBattle: on, wandererLimitScalesWithPlayers: off,
            smithingStaminaRecoveryOutsideSettlements: on, enableHeroExecutions: on, enablePlayerClanMemberExecutions: on,
        }),
    },
] as const;

type Json = Record<string, unknown>;
const BYTE_ORDER_MARK = "\uFEFF";
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a file as the game does, with comments and trailing commas; null when it is no JSON object. */
export function readConfig(text: string): Json | null {
    if (text.trim() === "") return {};
    const errors: ParseError[] = [];
    const config: unknown = parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text, errors, { allowTrailingComma: true });
    return errors.length === 0 && isObject(config) ? config : null;
}

/** The key as the file spells it: the game does not care about capitals, and takes the last of two. */
function spelling(config: unknown, key: string): string {
    return isObject(config) ? Object.keys(config).findLast((name) => name.toLowerCase() === key.toLowerCase()) ?? key : key;
}

/** Where a setting is in its file. */
function pathOf(config: Json, { key, section }: GameSetting): string[] {
    if (section === null) return [spelling(config, key)];
    const holder = spelling(config, section);
    return [holder, spelling(config[holder], key)];
}

/** The value a file gives a setting, or the game's own one; undefined when that is not known here. Numbers and names may be spelled as the game also takes them. */
export function valueOf(config: Json, setting: GameSetting): unknown {
    const found = pathOf(config, setting).reduce<unknown>((holder, key) => isObject(holder) ? holder[key] : undefined, config);
    if (setting.type === "number" && typeof found === "string") return toNumber(found);
    // The dedicated server drops its whole file, password included, over any other value of the wrong type; the mod is less strict.
    if (setting.file === "server-config.json" && found !== undefined) return found;
    if (found === undefined || found === null) return setting.initial;
    const text = String(found).toLowerCase();
    if (setting.type === "choice") return setting.choices.find((choice) => choice.toLowerCase() === text) ?? found;
    if (setting.type === "switch") return ["true", "false"].includes(text) ? text === "true" : found;
    return found;
}

/** The number a text means, or the text itself when it is none. */
export function toNumber(text: string): number | string {
    return text.trim() === "" || !Number.isFinite(Number(text)) ? text : Number(text);
}

/** Whether the game takes a value for a setting, or none. */
export function isValid(setting: GameSetting, value: unknown): boolean {
    if (value === undefined) return true;
    if (setting.type === "switch") return typeof value === "boolean";
    if (setting.type === "choice") return setting.choices.some((choice) => choice === value);
    return typeof value === "number" && value >= setting.min && value <= setting.max && (!setting.whole || Number.isInteger(value));
}

/** Changes one value in the text of its file; everything else stays, comments included. */
export function withValue(text: string, setting: GameSetting, value: unknown): string {
    const mark = text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : "";
    const json = text.slice(mark.length).trim() === "" ? "{}" : text.slice(mark.length);
    return mark + applyEdits(json, modify(json, pathOf(readConfig(json) ?? {}, setting), value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
}

/** The settings whose new value the game would not take; a value that was already there is not the viewer's mistake. */
export function invalidSettings(saved: ConfigTexts, draft: ConfigTexts): GameSetting[] {
    return SETTING_GROUPS.flatMap(({ file, settings }) => {
        const before = readConfig(saved[file]);
        const now = readConfig(draft[file]);
        if (now === null) return [];
        return settings.filter((setting) => {
            const value = valueOf(now, setting);
            return !isValid(setting, value) && (before === null || valueOf(before, setting) !== value);
        });
    });
}
