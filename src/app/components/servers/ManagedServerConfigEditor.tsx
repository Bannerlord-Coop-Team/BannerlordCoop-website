"use client";

import { advancedStartDefaults, type AdvancedStart } from "../../../../supabase/functions/_shared/advanced-start";
import { advancedStartCatalog } from "../../../../supabase/functions/_shared/advanced-start-catalog";
import { configurationMessages } from "@/app/servers/managed-server-messages";

import { useTranslations } from "@/app/lib/localization/client";
import type { Translator } from "@/app/lib/localization/types";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";
import { readManagedServerConfigFiles, saveManagedServerConfig } from "@/app/servers/managed-server-config-actions";
import { fileButtonClass, filePrimaryButtonClass } from "./server-file-styles";
import { segmentedButtonClass, segmentedGroupClass } from "./segmented-controls";
import { workspaceNoticeClass } from "./server-workspace-ui";
import { useServerWorkspaceSectionShown } from "./ServerManagementWorkspace";
import { AdvancedStartFieldset } from "./AdvancedStartFieldset";
import { supportsVersion } from "@/app/lib/hosting/build-version";
import { advancedStartLabel, advancedStartRefusal, supportsAdvancedStarts, withStartEdit } from "@/app/lib/hosting/advanced-starts";
import {
    MANAGED_DIFFICULTY_LEVELS, MANAGED_GOLD_FOOD_CHANGE_MODES, MANAGED_LORD_DEFECTION_RETRY_MODES,
    parseManagedServerConfiguration, type ManagedServerConfiguration,
} from "../../../../supabase/functions/_shared/managed-server-configuration";
import type { RunnerConfigurationFile, RunnerConfigurationPart } from "../../../../supabase/functions/_shared/server-configuration-contract";

export type ConfigAccess = { serverId: string; userId: string; canEdit: boolean };
type Settings = { serverConfig: ManagedServerConfiguration["serverConfig"]; modConfig: ManagedServerConfiguration["modConfig"] };
type Live = { server: RunnerConfigurationFile | null; mod: RunnerConfigurationFile | null };
type Group = "serverConfig" | "difficulty" | "advancedStart" | "modOptions";
type Field = { key: string; label: string; help?: string } & (
    | { kind: "boolean" }
    | { kind: "integer"; min: number; max: number }
    | { kind: "number"; min: number; max: number; step: number }
    | { kind: "choice"; options: readonly string[] });
type StartField = Field & { key: keyof AdvancedStart };
// The start group carries StartField keys so the start layout can place each field; other groups use plain fields.
type GroupFields = { group: Exclude<Group, "advancedStart">; fields: Field[] } | { group: "advancedStart"; fields: StartField[] };

const inputClass = "mt-2 block w-full min-w-0 rounded-md border border-white/15 bg-background px-3 py-2 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-400";

// Resolves the label for an unchanged configuration choice value.
function configurationChoiceLabel(value: string, t: Translator["t"]) {
    return t(`configuration.option.${value}`);
}
// Selects the configuration group without modifying its values.
function groupValues(settings: Settings, group: Group): Record<string, unknown> {
    return (group === "serverConfig" ? settings.serverConfig : settings.modConfig[group]) as unknown as Record<string, unknown>;
}
// Updates the selected draft setting without altering other configuration.
function withValue(settings: Settings, group: Group, key: string, value: unknown): Settings {
    if (group === "serverConfig") return { ...settings, serverConfig: { ...settings.serverConfig, [key]: value } };
    return { ...settings, modConfig: { ...settings.modConfig, [group]: { ...groupValues(settings, group), [key]: value } } };
}
// Reports the existing numeric validation rule using injected presentation.
function numberProblem(field: Field, value: unknown, t: Translator["t"], number: Translator["number"]): string | null {
    if (field.kind !== "integer" && field.kind !== "number") return null;
    if (typeof value !== "number" || Number.isNaN(value)) return t("configEditor.enterANumber");
    if (field.kind === "integer" && !Number.isInteger(value)) return t("configEditor.enterAWholeNumber");
    if (value < field.min || value > field.max) return t("configEditor.enterAValueFromMinToMax", { min: number(field.min), max: number(field.max) });
    return null;
}
// Serializes editable configuration without translating its payload.
function pretty(settings: Settings) { return JSON.stringify({ serverConfig: settings.serverConfig, modConfig: settings.modConfig }, null, 2); }
// Validates configuration shape and injects detailed parser diagnostics.
function parseSettings(value: unknown, t: Translator["t"], maximumBattleSize: number): Settings {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(t("configEditor.expectedAnObjectWithServerconfigAndModconfig"));
    const keys = Object.keys(value);
    if (keys.length !== 2 || !("serverConfig" in value) || !("modConfig" in value)) throw new Error(t("configEditor.expectedExactlyServerconfigAndModconfig"));
    const parsed = parseManagedServerConfiguration({ schemaVersion: 1, ...(value as object) }, configurationMessages(t));
    if (parsed.modConfig.modOptions.battleSize > maximumBattleSize) throw new Error(t("configEditor.someValuesAreMissingOrOutOfRangeCheckThe"));
    return { serverConfig: parsed.serverConfig, modConfig: parsed.modConfig };
}
// Compares serialized settings to detect unsaved changes.
function sameSettings(a: unknown, b: unknown) { return JSON.stringify(a) === JSON.stringify(b); }
// Replaces the draft's start choices without altering other configuration.
function withStarts(settings: Settings, advancedStart: AdvancedStart): Settings {
    return { ...settings, modConfig: { ...settings.modConfig, advancedStart } };
}
// Applies one form edit; start edits follow the start rules, which may restore saved values.
function withEdit(settings: Settings, group: Group, key: string, value: unknown, savedStarts: AdvancedStart): Settings {
    if (group !== "advancedStart") return withValue(settings, group, key, value);
    return withStarts(settings, withStartEdit(settings.modConfig.advancedStart, key, value, savedStarts));
}
// Builds one form field per pinned catalog start option, with its bounds and help.
function advancedStartFields(t: Translator["t"], number: Translator["number"]): StartField[] {
    return advancedStartCatalog.options.map((option): StartField => {
        const label = advancedStartLabel(option.key, t);
        if (option.type !== "integer") return { key: option.key, label, kind: "boolean" };
        const help = option.key === "maxSiblings" ? t("advancedStart.siblingHelp", { min: number(option.min), max: number(option.max) }) : undefined;
        return { key: option.key, label, kind: "integer", min: option.min, max: option.max, help };
    });
}
// Combines the last confirmed runner files, or null until both are known.
function liveSettings({ server, mod }: Live): Settings | null {
    return server && mod ? { serverConfig: server.settings as Settings["serverConfig"], modConfig: mod.settings as Settings["modConfig"] } : null;
}
// Keeps War Sails at the value read from the server: the active campaign sets it, so no edit may change it.
function withReadWarSails(settings: Settings, read: Settings | null): Settings {
    if (!read || settings.modConfig.modOptions.warSails === read.modConfig.modOptions.warSails) return settings;
    return withValue(settings, "modOptions", "warSails", read.modConfig.modOptions.warSails);
}
// Returns the War Sails value JSON text asks for when it differs from the one the active campaign set, otherwise null.
function requestedWarSailsChange(text: string, read: Settings | null): boolean | null {
    if (!read) return null;
    let requested: unknown;
    try { requested = JSON.parse(text)?.modConfig?.modOptions?.warSails; } catch { return null; }
    if (typeof requested !== "boolean" || requested === read.modConfig.modOptions.warSails) return null;
    return requested;
}
// Keeps the editor's layout visible while live values are being fetched.
function ConfigLoadingSkeleton({ groups, label }: { groups: readonly { title: string; fields: readonly Field[] }[]; label: string }) {
    return <div role="status" aria-label={label} className="space-y-6" data-config-loading-skeleton>
        {groups.map(({ title, fields }) => <section key={title} aria-hidden="true" className="space-y-3">
            <div className="h-4 w-36 animate-pulse rounded bg-white/10" />
            <div className="grid gap-4 sm:grid-cols-2">
                {fields.map((field) => <div key={field.key} className="space-y-2">
                    <div className="h-3 w-32 animate-pulse rounded bg-white/10" />
                    <div className={`h-10 animate-pulse rounded-md border border-white/10 bg-white/[0.04] ${field.kind === "boolean" ? "w-64 max-w-full" : "w-full"}`} />
                </div>)}
            </div>
        </section>)}
    </div>;
}
// Finds a JSON syntax error's line and column from the position the browser reports, when it reports one.
function jsonErrorLocation(text: string, error: SyntaxError) {
    const lineColumn = /line (\d+) column (\d+)/u.exec(error.message);
    if (lineColumn) return { line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
    const position = /position (\d+)/u.exec(error.message);
    if (!position) return null;
    const before = text.slice(0, Number(position[1])).split("\n");
    return { line: before.length, column: before.at(-1)!.length + 1 };
}
// Keeps the browser's description of a JSON error without its location wording, which is shown separately.
function jsonErrorDetail(error: SyntaxError) {
    return error.message.replace(/^JSON\.parse: /u, "").replace(/\s+(?:in JSON )?at (?:position \d+|line \d+ column \d+).*$/u, "").trim();
}
// Describes why JSON text could not become a draft.
function jsonEditError(text: string, error: unknown, t: Translator["t"]) {
    if (error instanceof SyntaxError) return jsonSyntaxMessage(text, error, t);
    if (error instanceof Error) return error.message;
    return t("configEditor.unsupportedSettings");
}
// Describes invalid JSON with its location when known.
function jsonSyntaxMessage(text: string, error: SyntaxError, t: Translator["t"]) {
    const location = jsonErrorLocation(text, error);
    const detail = jsonErrorDetail(error) || error.message;
    return location
        ? t("configEditor.thisIsnTValidJsonLineColumnDetail", { line: location.line, column: location.column, detail })
        : t("configEditor.thisIsnTValidJsonDetail", { detail });
}

type ConfigEditorProps = {
    configuration?: ManagedServerConfiguration;
    installedVersion?: string | null;
    access?: ConfigAccess;
    notice?: ReactNode;
};

// Keys editable configuration state to the current account and server.
export function ManagedServerConfigEditor(props: ConfigEditorProps) {
    const { access } = props;
    return <ConfigSession key={access ? `${access.userId}:${access.serverId}` : "preview"} {...props} />;
}

// Presents live configuration editing and localized validation feedback.
function ConfigSession({ configuration, installedVersion, access, notice }: ConfigEditorProps) {
    const { t, number, locale } = useTranslations("managed-server");
    const [battleSizeLimit, setBattleSizeLimit] = useState<1000 | 12000>(1000);
    const shown = useServerWorkspaceSectionShown("Save & config");
    const previouslyShown = useRef(shown);
    const battleSizeRead = useRef(0);
    const SERVER_FIELDS: Field[] = [
        { key: "autosaveMinutes", label: t("configuration.field.autosaveMinutes"), kind: "integer", min: 0, max: 1440, help: t("configEditor.0TurnsAutosaveOff") },
        { key: "logFile", label: t("configuration.field.logFile"), kind: "boolean" },
        { key: "steam", label: t("configuration.field.steam"), kind: "boolean" },
        { key: "tracePublish", label: t("configuration.field.tracePublish"), kind: "boolean" },
        { key: "traceBandits", label: t("configuration.field.traceBandits"), kind: "boolean" },
    ];
    const DIFFICULTY_FIELDS: Field[] = [
        { key: "playerReceivedDamage", label: t("configuration.field.playerReceivedDamage"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "playerTroopsReceivedDamage", label: t("configuration.field.playerTroopsReceivedDamage"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "combatAIDifficulty", label: t("configuration.field.combatAIDifficulty"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "recruitmentDifficulty", label: t("configuration.field.recruitmentDifficulty"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "playerMapMovementSpeed", label: t("configuration.field.playerMapMovementSpeed"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "stealthAndDisguiseDifficulty", label: t("configuration.field.stealthAndDisguiseDifficulty"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "persuasionSuccessChance", label: t("configuration.field.persuasionSuccessChance"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "clanMemberDeathChance", label: t("configuration.field.clanMemberDeathChance"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "battleDeath", label: t("configuration.field.battleDeath"), kind: "choice", options: MANAGED_DIFFICULTY_LEVELS },
        { key: "birthAndDeath", label: t("configuration.field.birthAndDeath"), kind: "boolean" },
        { key: "autoAllocateClanMemberPerks", label: t("configuration.field.autoAllocateClanMemberPerks"), kind: "boolean" },
    ];
    const MOD_OPTION_FIELDS: Field[] = [
        { key: "battleSize", label: t("configuration.field.battleSize"), kind: "integer", min: 200, max: battleSizeLimit, help: t("configEditor.battleSizeHelp") },
        { key: "fastForwardEnabled", label: t("configuration.field.fastForwardEnabled"), kind: "boolean" },
        { key: "autoPauseEnabled", label: t("configuration.field.autoPauseEnabled"), kind: "boolean" },
        { key: "mapClickChangesTime", label: t("configuration.field.mapClickChangesTime"), kind: "boolean", help: t("configEditor.mapClickChangesTimeHelp") },
        { key: "clientsCanUseCheats", label: t("configuration.field.clientsCanUseCheats"), kind: "boolean" },
        { key: "goldFoodInfluenceChangeInSettlements", label: t("configuration.field.goldFoodInfluenceChangeInSettlements"), kind: "boolean" },
        { key: "goldFoodInfluenceChangeInBattles", label: t("configuration.field.goldFoodInfluenceChangeInBattles"), kind: "choice", options: MANAGED_GOLD_FOOD_CHANGE_MODES },
        { key: "goldFoodInfluenceChangeForDisconnectedPlayers", label: t("configuration.field.goldFoodInfluenceChangeForDisconnectedPlayers"), kind: "boolean" },
        // ControlPlane permits this 0.1.6 option on legacy runners with no recognizable build version.
        ...(supportsVersion(installedVersion, "0.1.6", { allowUnknown: true }) ? [
            { key: "blockAiWarDeclarationsOnOfflinePlayers", label: t("configuration.field.blockAiWarDeclarationsOnOfflinePlayers"), kind: "boolean" as const },
        ] : []),
        { key: "playerBattleAiJoinWindowHours", label: t("configuration.field.playerBattleAiJoinWindowHours"), kind: "integer", min: 0, max: 8760 },
        { key: "speedLimitWhilePlayersInBattle", label: t("configuration.field.speedLimitWhilePlayersInBattle"), kind: "boolean" },
        { key: "wandererLimit", label: t("configuration.field.wandererLimit"), kind: "integer", min: 0, max: 1000 },
        { key: "wandererLimitScalesWithPlayers", label: t("configuration.field.wandererLimitScalesWithPlayers"), kind: "boolean" },
        { key: "playerKingdomClanTierRequired", label: t("configuration.field.playerKingdomClanTierRequired"), kind: "integer", min: 0, max: 6 },
        { key: "smithingStaminaRecoveryOutsideSettlements", label: t("configuration.field.smithingStaminaRecoveryOutsideSettlements"), kind: "boolean" },
        { key: "smithingStaminaRecoveryMultiplier", label: t("configuration.field.smithingStaminaRecoveryMultiplier"), kind: "number", min: 0, max: 100, step: 0.01 },
        { key: "maximumLootersMultiplier", label: t("configuration.field.maximumLootersMultiplier"), kind: "number", min: 0, max: 100, step: 0.1 },
        { key: "looterPartySizeMultiplier", label: t("configuration.field.looterPartySizeMultiplier"), kind: "number", min: 0, max: 100, step: 0.1 },
        { key: "lordDefectionRetries", label: t("configuration.field.lordDefectionRetries"), kind: "choice", options: MANAGED_LORD_DEFECTION_RETRY_MODES },
        { key: "enableHeroExecutions", label: t("configuration.field.enableHeroExecutions"), kind: "boolean" },
        { key: "enablePlayerClanMemberExecutions", label: t("configuration.field.enablePlayerClanMemberExecutions"), kind: "boolean" },
    ];
    const supportsStarts = supportsAdvancedStarts(installedVersion);
    const GROUPS: ({ title: string } & GroupFields)[] = [
        { group: "serverConfig", title: t("configEditor.serverSettings"), fields: SERVER_FIELDS },
        { group: "difficulty", title: t("configEditor.difficulty"), fields: DIFFICULTY_FIELDS },
        { group: "advancedStart", title: t("advancedStart.title"), fields: advancedStartFields(t, number) },
        { group: "modOptions", title: t("configEditor.gameplayOptions"), fields: MOD_OPTION_FIELDS },
    ];
    const stored: Settings | null = configuration ? { serverConfig: configuration.serverConfig, modConfig: configuration.modConfig } : null;
    const [mode, setMode] = useState<"form" | "json">("form");
    const [live, setLive] = useState<Live>({ server: null, mod: null });
    const [loadState, setLoadState] = useState<"idle" | "loading" | "ready" | "failed">(access ? "loading" : "idle");
    const [loadMessage, setLoadMessage] = useState("");
    const [loadVersion, setLoadVersion] = useState(0);
    const [draft, setDraft] = useState<Settings | null>(stored);
    const [jsonText, setJsonText] = useState(stored ? pretty(stored) : "");
    const [jsonError, setJsonError] = useState("");
    const [message, setMessage] = useState("");
    const [stale, setStale] = useState(false);
    const [pending, startTransition] = useTransition();
    const requests = useRef<Record<RunnerConfigurationPart, { requestId: string; body: string } | null>>({ server: null, mod: null });

    const serverId = access?.serverId;
    const userId = access?.userId;
    useEffect(() => {
        if (!serverId || !userId) return;
        let cancelled = false;
        const limitRead = ++battleSizeRead.current;
        void (async () => {
            const files = await readManagedServerConfigFiles(serverId, userId).catch(() => null);
            if (cancelled) return;
            if (limitRead === battleSizeRead.current) setBattleSizeLimit(files?.maximumBattleSize === 12000 ? 12000 : 1000);
            const server = files?.server ?? null;
            const mod = files?.mod ?? null;
            if (server?.ok && mod?.ok && server.file.configPart === "server" && mod.file.configPart === "mod") {
                const settings: Settings = { serverConfig: server.file.settings, modConfig: mod.file.settings };
                setLive({ server: server.file, mod: mod.file });
                setDraft(settings); setJsonText(pretty(settings)); setJsonError(""); setStale(false);
                setLoadState("ready");
            } else {
                setLoadMessage((server && !server.ok ? server.message : mod && !mod.ok ? mod.message : null) ?? t("configEditor.theLiveConfigurationCouldNotBeLoadedTryAgain"));
                setLoadState("failed");
            }
        })();
        return () => { cancelled = true; };
    }, [serverId, userId, loadVersion]);

    // Mods can change while this panel stays mounted on another tab. Refresh its limit without discarding edits.
    useEffect(() => {
        const reopened = shown && !previouslyShown.current;
        previouslyShown.current = shown;
        if (!reopened || !serverId || !userId) return;
        let cancelled = false;
        const limitRead = ++battleSizeRead.current;
        void readManagedServerConfigFiles(serverId, userId).catch(() => null).then(files => {
            if (!cancelled && limitRead === battleSizeRead.current) setBattleSizeLimit(files?.maximumBattleSize === 12000 ? 12000 : 1000);
        });
        return () => { cancelled = true; };
    }, [shown, serverId, userId]);

    const baseline: Settings | null = (loadState === "ready" ? liveSettings(live) : null) ?? stored;
    const savedStarts = baseline?.modConfig.advancedStart ?? advancedStartDefaults;
    const editable = access?.canEdit === true && loadState === "ready" && !pending;
    const gameplayWrite = draft && baseline && !sameSettings(draft.modConfig, baseline.modConfig) ? draft.modConfig : null;
    const dirtyParts = draft && baseline ? ([
        ...(sameSettings(draft.serverConfig, baseline.serverConfig) ? [] : [t("configEditor.serverSettings2")]),
        ...(gameplayWrite ? [t("configEditor.gameplaySettings")] : []),
    ]) : [];
    // JSON that does not parse yet is still an edit the user may want to discard.
    const dirty = dirtyParts.length > 0 || jsonError !== "";
    const warSailsRequest = mode === "json" ? requestedWarSailsChange(jsonText, baseline) : null;
    const startsRefusal = advancedStartRefusal(installedVersion, gameplayWrite, t);
    const problems = draft ? GROUPS.flatMap(({ group, fields }) => fields.filter((field) => numberProblem(field, groupValues(draft, group)[field.key], t, number) !== null)) : [];
    const canSave = editable && dirty && !jsonError && startsRefusal === null && problems.length === 0;

    // Reloads current configuration, confirming first when that would discard unsaved edits.
    function reload() {
        if (!access) return;
        if (dirty && !window.confirm(t("configEditor.reloadTheSettingsFromTheServerYourUnsavedChangesWillBeLost"))) return;
        setLoadState("loading"); setMessage(""); setStale(false); setLoadVersion((value) => value + 1);
    }
    // Switches views; invalid JSON can be left behind after confirming its edits will be dropped.
    function switchMode(next: "form" | "json") {
        if (next === mode || !draft) return;
        if (next === "json") setJsonText(pretty(draft));
        else if (jsonError) {
            if (!window.confirm(t("configEditor.switchToTheFormYourJsonEditsSinceItWasLastValidWillBeDiscarded"))) return;
            setJsonText(pretty(draft)); setJsonError("");
        }
        setMessage("");
        setMode(next);
    }
    // Parses a JSON draft and reports validation without changing saved settings.
    function editJson(text: string) {
        setJsonText(text); setMessage("");
        let parsed: Settings;
        try { parsed = parseSettings(JSON.parse(text), t, battleSizeLimit); }
        catch (error) {
            setJsonError(jsonEditError(text, error, t));
            return;
        }
        setDraft(withReadWarSails(parsed, baseline));
        setJsonError("");
    }
    // Restores the draft from the last confirmed configuration.
    function discard() {
        if (!baseline) return;
        setDraft(baseline); setJsonText(pretty(baseline)); setJsonError(""); setMessage("");
    }
    // Puts every start back to its default in the draft only; the owner still saves it.
    function resetStarts() {
        if (!draft) return;
        setDraft(withStarts(draft, advancedStartDefaults)); setMessage("");
    }
    // Submits the existing settings operation and presents its outcome.
    function save() {
        if (!access || !draft || !canSave) return;
        let parsed: Settings;
        try { parsed = withReadWarSails(parseSettings({ serverConfig: draft.serverConfig, modConfig: draft.modConfig }, t, battleSizeLimit), baseline); }
        catch { setMessage(t("configEditor.someValuesAreMissingOrOutOfRangeCheckThe")); return; }
        setMessage("");
        startTransition(async () => {
            const saved: string[] = [];
            let next = live;
            for (const part of ["server", "mod"] as const) {
                const current = next[part];
                const settings = part === "server" ? parsed.serverConfig : parsed.modConfig;
                if (!current || sameSettings(settings, current.settings)) continue;
                const body = { serverId: access.serverId, configPart: part, expectedRevision: current.revision, settings };
                const encoded = JSON.stringify(body);
                const previous = requests.current[part];
                // A lost response is retried with the same request so the runner replays instead of re-applying.
                const requestId = previous?.body === encoded ? previous.requestId : crypto.randomUUID();
                requests.current[part] = { requestId, body: encoded };
                let response: Awaited<ReturnType<typeof saveManagedServerConfig>> | null = null;
                try { response = await saveManagedServerConfig({ requestId, ...body }, access.userId); } catch { response = null; }
                if (!response?.ok) {
                    response ??= { ok: false, message: t("configEditor.connectionInterruptedSaveAgainToRetryTheSameRequest"), reload: false, notSubmitted: false };
                    if (response.reload || response.notSubmitted) requests.current[part] = null;
                    setStale(response.reload);
                    setMessage([...saved.map((name) => t("configEditor.savedName", { name: name })), response.message].join(" "));
                    return;
                }
                requests.current[part] = null;
                next = { ...next, [part]: response.file };
                setLive(next);
                saved.push(part === "server" ? t("configEditor.serverSettings2") : t("configEditor.gameplaySettings"));
            }
            // ControlPlane may change what it saves, such as turning tick tracing off. Its answer replaces the draft.
            const confirmed = liveSettings(next) ?? parsed;
            setDraft(confirmed); setJsonText(pretty(confirmed));
            setMessage(saved.length ? t("configEditor.savedValue1RestartTheServerToApplyTheNewSettings", { value1: new Intl.ListFormat(locale, { type: "conjunction" }).format(saved) }) : t("configEditor.noChangesToSave"));
        });
    }

    const status = !access ? (stored ? t("configEditor.onlyTheServerOwnerCanEditConfigurationThisIsThe") : t("configEditor.configurationIsUnavailableForThisServer"))
        : loadState === "loading" ? t("configEditor.loadingTheServerSCurrentConfiguration")
        : loadState === "failed" ? loadMessage
        : access.canEdit ? null : t("configEditor.onlyTheServerOwnerCanEditConfiguration");

    // Renders one configuration field as a checkbox, choice or number input bound to the draft.
    function renderField(group: Group, field: Field) {
        if (!draft) return null;
        const id = `config-${group}-${field.key}`;
        const value = groupValues(draft, group)[field.key];
        const update = (next: unknown) => {
            setDraft(withEdit(draft, group, field.key, next, savedStarts));
            setMessage("");
        };
        if (field.kind === "boolean") return <label key={field.key} htmlFor={id} className="flex items-start gap-3 text-sm">
            <input id={id} type="checkbox" className="mt-1 accent-gold" checked={value === true} onChange={(event) => update(event.target.checked)} />
            <span>{field.label}{field.help && <span className="mt-1 block text-xs text-foreground-muted">{field.help}</span>}</span>
        </label>;
        if (field.kind === "choice") return <div key={field.key}>
            <label htmlFor={id} className="text-sm">{field.label}</label>
            <select id={id} className={inputClass} value={typeof value === "string" ? value : ""} onChange={(event) => update(event.target.value)}>
                {field.options.map((option) => <option key={option} value={option}>{configurationChoiceLabel(option, t)}</option>)}
            </select>
        </div>;
        const problem = numberProblem(field, value, t, number);
        return <div key={field.key}>
            <label htmlFor={id} className="text-sm">{field.label}</label>
            <input id={id} type="number" inputMode={field.kind === "integer" ? "numeric" : "decimal"} min={field.min} max={field.max} step={field.kind === "integer" ? 1 : field.step}
                className={inputClass} value={typeof value === "number" && !Number.isNaN(value) ? value : ""} aria-invalid={problem ? true : undefined} aria-describedby={problem || field.help ? `${id}-help` : undefined}
                onChange={(event) => update(event.target.value === "" ? Number.NaN : Number(event.target.value))} />
            {(problem || field.help) && <p id={`${id}-help`} className={`mt-1 text-xs ${problem ? "text-red-200" : "text-foreground-muted"}`}>{problem ?? field.help}</p>}
        </div>;
    }

    return <div className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className={segmentedGroupClass} role="group" aria-label={t("configEditor.configEditorMode")}>
                <button type="button" disabled={!draft} aria-pressed={mode === "form"} className={segmentedButtonClass} onClick={() => switchMode("form")}>{t("configEditor.form")}</button>
                <button type="button" disabled={!draft} aria-pressed={mode === "json"} className={segmentedButtonClass} onClick={() => switchMode("json")}>{t("configEditor.json")}</button>
            </div>
            {access && <button type="button" className={fileButtonClass} disabled={loadState === "loading" || pending} onClick={reload}><RefreshCw aria-hidden className="size-4" />{t("configEditor.reloadSettings")}</button>}
        </div>
        <p id="config-help" role={loadState === "failed" ? "alert" : undefined} className="mb-4 flex items-start gap-2 text-xs leading-5 text-foreground-muted empty:hidden">
            {loadState === "loading" && <LoaderCircle aria-hidden className="mt-0.5 size-3.5 shrink-0 animate-spin" />}{status}
        </p>
        {loadState === "loading" ? <ConfigLoadingSkeleton groups={GROUPS} label={t("configEditor.loadingSkeleton")} /> : draft && mode === "json" && <>
            <label htmlFor="config-json" className="mb-2 block text-xs text-foreground-muted">{t("configEditor.managedConfigurationJson")}</label>
            <textarea id="config-json" spellCheck={false} disabled={!editable} value={jsonText} onChange={(event) => editJson(event.target.value)} aria-invalid={jsonError ? true : undefined} aria-describedby={jsonError ? "config-json-error config-help" : "config-help"} className="min-h-64 w-full resize-y rounded-md border border-white/15 bg-background px-3 py-2.5 font-mono text-sm leading-7 text-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-400" />
            {jsonError && <p id="config-json-error" role="alert" className="mt-2 text-sm text-red-200">{jsonError}</p>}
            {warSailsRequest !== null && <p id="config-json-war-sails" role="status" className={`mt-2 ${workspaceNoticeClass}`}>{t(warSailsRequest ? "configEditor.warSailsSetByCampaignOn" : "configEditor.warSailsSetByCampaignOff")}</p>}
        </>}
        {loadState !== "loading" && draft && mode === "form" && <div className="space-y-6">
            {GROUPS.map(({ group, title, fields }) => {
                if (group === "advancedStart") return <AdvancedStartFieldset
                    key={group}
                    title={title}
                    fields={fields}
                    starts={draft.modConfig.advancedStart}
                    warSails={draft.modConfig.modOptions.warSails}
                    supported={supportsStarts}
                    editable={editable}
                    onReset={resetStarts}
                    renderField={(field) => renderField(group, field)} />;
                return <fieldset key={group} disabled={!editable} className="min-w-0">
                    <legend className="text-sm font-semibold">{title}</legend>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">{fields.filter((field) => field.kind !== "boolean").map((field) => renderField(group, field))}</div>
                    {fields.some((field) => field.kind === "boolean") && <div className="mt-4 grid gap-x-6 gap-y-3 rounded-md border border-white/10 bg-white/[0.02] p-4 sm:grid-cols-2">{fields.filter((field) => field.kind === "boolean").map((field) => renderField(group, field))}</div>}
                </fieldset>;
            })}
        </div>}
        {startsRefusal && <p id="config-starts-error" role="alert" className="mt-4 text-sm text-red-200">{startsRefusal}</p>}
        {notice}
        {message && <p role="status" className={`mt-4 ${workspaceNoticeClass}`}>{pending && <LoaderCircle aria-hidden className="mr-2 inline size-4 animate-spin" />}{message}{stale && <> <button type="button" className="underline" onClick={reload}>{t("configEditor.reloadSettings")}</button></>}</p>}
        {/* Unsaved changes pin the bar to the bottom of the viewport so it stays visible while the form scrolls. */}
        {dirty && <div aria-hidden="true" className="h-20" />}
        <div data-unsaved-bar={dirty ? "pinned" : undefined} className={dirty ? "fixed inset-x-0 bottom-0 z-30 border-t border-gold/60 bg-surface shadow-[0_-12px_32px_rgba(0,0,0,0.45)]" : "-mx-5 -mb-5 mt-5 rounded-b-lg border-t border-white/10 bg-surface"}>
            <div className={dirty ? "bg-linear-to-r from-gold/15 to-gold/5" : ""}>
                <div className={`flex flex-wrap items-center justify-between gap-3 py-4 ${dirty ? "site-container" : "px-5"}`}>
                    <p className="text-sm text-foreground-muted">{dirty ? <span className="flex items-center gap-2 font-semibold text-gold"><CircleAlert className="size-4 shrink-0" aria-hidden="true" />{jsonError ? t("configEditor.theJsonHasUnsavedEditsThatArenTValidYet") : t("configEditor.unsavedChanges", { settings: new Intl.ListFormat(locale, { type: "conjunction" }).format(dirtyParts) })}</span> : t("configEditor.noPendingChanges")}</p>
                    <div className="ml-auto flex gap-2">
                        <button type="button" disabled={!dirty || pending} className={fileButtonClass} onClick={discard}>{t("configEditor.discard")}</button>
                        <button type="button" disabled={!canSave} className={filePrimaryButtonClass} onClick={save}>{pending ? t("configEditor.saving") : t("configEditor.saveConfig")}</button>
                    </div>
                </div>
            </div>
        </div>
    </div>;
}
