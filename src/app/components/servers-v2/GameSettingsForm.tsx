"use client";

import { useTranslations } from "@/app/lib/localization/client";
import { inputClass } from "./styles";

/** The game settings by group: those with a value first, then the ones that are on or off. */
const GROUPS = [
    { id: "server", values: ["autosaveMinutes"], switches: ["logFile", "steam", "traceTick", "tracePublish", "traceBandits"] },
    {
        id: "difficulty",
        values: ["playerReceivedDamage", "playerTroopsReceivedDamage", "combatAIDifficulty", "recruitmentDifficulty", "playerMapMovementSpeed", "stealthAndDisguiseDifficulty", "persuasionSuccessChance", "clanMemberDeathChance", "battleDeath"],
        switches: ["birthAndDeath", "autoAllocateClanMemberPerks"],
    },
    {
        id: "gameplay",
        values: ["battleSize", "goldFoodInfluenceChangeInBattles", "playerBattleAiJoinWindowHours", "wandererLimit", "playerKingdomClanTierRequired", "smithingStaminaRecoveryMultiplier", "maximumLootersMultiplier", "looterPartySizeMultiplier", "lordDefectionRetries"],
        switches: ["fastForwardEnabled", "autoPauseEnabled", "mapClickChangesTime", "clientsCanUseCheats", "goldFoodInfluenceChangeInSettlements", "goldFoodInfluenceChangeForDisconnectedPlayers", "blockAiWarDeclarationsOnOfflinePlayers", "speedLimitWhilePlayersInBattle", "wandererLimitScalesWithPlayers", "smithingStaminaRecoveryOutsideSettlements", "enableHeroExecutions", "enablePlayerClanMemberExecutions"],
    },
] as const;

/** The form for the game's own settings; it has no values until the API can read and change single settings. */
export function GameSettingsForm() {
    const { t } = useTranslations("server-v2");
    return <div className="space-y-6">{GROUPS.map(({ id, values, switches }) => <fieldset key={id} className="min-w-0">
        <legend className="text-sm font-semibold">{t(`setting.group.${id}`)}</legend>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">{values.map((key) => <label key={key} className="text-sm">{t(`setting.${key}`)}<input className={`${inputClass} mt-2`} /></label>)}</div>
        <div className="mt-4 grid gap-x-6 gap-y-3 rounded-md border border-white/10 bg-white/[0.02] p-4 sm:grid-cols-2">{switches.map((key) =>
            <label key={key} className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 accent-gold" />{t(`setting.${key}`)}</label>)}</div>
    </fieldset>)}</div>;
}
