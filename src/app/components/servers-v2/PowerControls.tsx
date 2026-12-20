"use client";

import { Play, RotateCw, Square } from "lucide-react";
import { useTranslations } from "@/app/lib/localization/client";
import { saveButtonClass, toolbarButtonClass } from "./styles";
import { canStart, type PowerAction, type ServerView } from "./use-server";

const ACTIONS: Record<PowerAction, { icon: typeof Play; button: string; tone: string }> = {
    start: { icon: Play, button: saveButtonClass, tone: "fill-current" },
    restart: { icon: RotateCw, button: toolbarButtonClass, tone: "" },
    stop: { icon: Square, button: toolbarButtonClass, tone: "text-red-400" },
};

/** Starts a stopped game, or restarts and stops a running one. */
export function PowerControls({ view, onStarted }: { view: ServerView; onStarted: () => void }) {
    const { t } = useTranslations("server-v2");
    const { server, status, pending } = view.state;
    const startable = canStart(view.state);
    const shown: readonly PowerAction[] = startable ? ["start"] : ["restart", "stop"];
    const enabled = pending === null && (startable || status?.kind === "RUNNING");

    /** Confirms what disconnects players, then runs the action. */
    async function run(action: PowerAction) {
        if (action !== "start" && !window.confirm(t(`power.${action}Confirm`, { name: server.name }))) return;
        const accepted = await view.power(action);
        if (accepted && action === "start") onStarted();
    }

    return <div role="group" aria-label={t("power.label")} className="flex flex-[2] gap-2 sm:flex-none">
        {shown.map((action) => {
            const { icon: Icon, button, tone } = ACTIONS[action];
            const active = pending === action;
            return <button key={action} type="button" disabled={!enabled} onClick={() => run(action)} className={`${button} flex-1 sm:flex-none`}>
                <Icon aria-hidden="true" className={`size-4 shrink-0 ${tone} ${active ? "animate-pulse motion-reduce:animate-none" : ""}`} />{t(`power.${action}`)}{active && "…"}</button>;
        })}
    </div>;
}
