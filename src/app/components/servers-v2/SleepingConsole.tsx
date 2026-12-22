"use client";

import { Moon, Play, Terminal } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { OperationNotice } from "./Notices";
import { ResourceUsage } from "./ResourceUsage";
import { saveButtonClass } from "./styles";
import { ActionNotice, Card } from "./ui";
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
    return <Card headingId="console-heading" icon={Terminal} title={t("console.title")} flush>
        <div className="flex min-h-72 flex-col items-center justify-center gap-6 px-5 py-11 text-center">
            {!waking && <>
                <Moon aria-hidden="true" strokeWidth={1.5} className="size-12 text-gold" />
                <div>
                    <h3 className="text-2xl font-semibold">{t("console.sleeping")}</h3>
                    <p className="mt-2 text-foreground-muted">{t("console.sleepingHint")}</p>
                </div>
                <button type="button" disabled={starting} onClick={start} className={`${saveButtonClass} min-h-12 min-w-48 !text-base`}>
                    <Play aria-hidden="true" className={`size-4 fill-current ${starting ? "animate-pulse motion-reduce:animate-none" : ""}`} />{t("power.start")}</button>
            </>}
            <OperationNotice view={view} operations={["wake"]} />
            {notices.power?.error && <ActionNotice view={view} place="power" />}
        </div>
        <ResourceUsage view={view} className="border-t border-white/10 px-5 py-3" />
    </Card>;
}
