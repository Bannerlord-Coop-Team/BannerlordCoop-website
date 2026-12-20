"use client";

import { Play } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { OperationNotice } from "./Notices";
import { saveButtonClass } from "./styles";
import { ActionNotice, ConsoleFrame } from "./ui";
import type { ServerView } from "./use-server";

/** The console tab of a sleeping server: one Start button, then the progress of waking up. */
export function SleepingConsole({ view, onStarted }: { view: ServerView; onStarted: () => void }) {
    const { t } = useTranslations("server-v2");
    const { status, notices } = view.state;
    const [starting, setStarting] = useState(false);

    /** Wakes the server, which also starts its game. */
    async function start() {
        setStarting(true);
        const accepted = await view.operate("power", "wake");
        setStarting(false);
        if (accepted) onStarted();
    }

    const waking = status?.active_operation === "wake";
    return <ConsoleFrame>
        <div className="flex min-h-80 flex-col items-start justify-end gap-6 bg-background px-5 pt-16 pb-8 sm:px-10 sm:pb-12">
            {!waking && <>
                <div>
                    <h3 className="font-display text-3xl leading-tight font-semibold sm:text-5xl">{t("console.sleeping")}</h3>
                    <p className="mt-3 max-w-md leading-7 text-foreground-muted">{t("console.sleepingHint")}</p>
                </div>
                <button type="button" disabled={starting} onClick={start} className={`${saveButtonClass} min-h-12 min-w-40`}>
                    <Play aria-hidden="true" className={`size-4 fill-current ${starting ? "animate-pulse motion-reduce:animate-none" : ""}`} />{t("power.start")}</button>
            </>}
            <OperationNotice view={view} operations={["wake"]} />
            {notices.power?.error && <ActionNotice view={view} place="power" />}
        </div>
    </ConsoleFrame>;
}
