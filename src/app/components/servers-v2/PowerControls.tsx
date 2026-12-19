"use client";

import { Play, RotateCw, Square } from "lucide-react";
import { useTranslations } from "@/app/lib/localization/client";
import { segmentedButtonClass, segmentedGroupClass } from "./styles";
import type { PowerAction, ServerView } from "./use-server";

const ACTIONS: readonly { action: PowerAction; icon: typeof Play; from: readonly string[] }[] = [
    { action: "start", icon: Play, from: ["STOPPED", "EXITED", "OFFLOADED"] },
    { action: "stop", icon: Square, from: ["RUNNING"] },
    { action: "restart", icon: RotateCw, from: ["RUNNING"] },
];

/** Starts, stops and restarts the game; starting a sleeping server wakes it. */
export function PowerControls({ view, onStarted }: { view: ServerView; onStarted: () => void }) {
    const { t } = useTranslations("server-v2");
    const { server, status, pending } = view.state;
    const waking = status?.active_operation === "wake";

    /** Confirms what disconnects players, then runs the action. */
    async function run(action: PowerAction) {
        if (action !== "start" && !window.confirm(t(`power.${action}Confirm`, { name: server.name }))) return;
        const accepted = status?.kind === "OFFLOADED" ? await view.operate("power", "wake") : await view.power(action);
        if (accepted && action === "start") onStarted();
    }

    return <div role="group" aria-label={t("power.label")} className={`${segmentedGroupClass} w-full sm:w-auto`}>
        {ACTIONS.map(({ action, icon: Icon, from }) => {
            const active = pending === action || (waking && action === "start");
            return <button key={action} type="button" disabled={pending !== null || !from.includes(status?.kind ?? "")} onClick={() => run(action)} className={`${segmentedButtonClass} flex-1 sm:flex-none`}>
                <Icon aria-hidden="true" className={`size-3.5 shrink-0 ${active ? "animate-pulse" : ""}`} />{t(`power.${action}`)}{active && "…"}</button>;
        })}
    </div>;
}
