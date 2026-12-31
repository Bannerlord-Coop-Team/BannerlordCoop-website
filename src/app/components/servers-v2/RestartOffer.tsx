"use client";

import { RotateCw } from "lucide-react";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass, noticeClass } from "./styles";
import { isReady, isRunning, type NoticePlace, type ServerView } from "./use-server";

/** Says that a saved change waits for the server's next start and, while the game runs, offers the restart. */
export function RestartOffer({ view, place, onRestarted }: { view: ServerView; /** Where a refused restart is explained. */ place: NoticePlace; onRestarted: () => void }) {
    const { t } = useTranslations("server-v2");

    /** Restarts after a warning about the players. */
    async function restart() {
        if (window.confirm(t("power.restartConfirm", { name: view.state.server.name })) && await view.power("restart", place)) onRestarted();
    }

    return <div role="status" className={`${noticeClass} flex max-w-xl flex-wrap items-center justify-between gap-3`}>
        <span>{t("restart.needed")}</span>
        {isRunning(view.state) && <button type="button" disabled={!isReady(view.state)} onClick={restart} className={buttonClass}><RotateCw aria-hidden="true" className="size-4" />{t("power.restart")}</button>}
    </div>;
}
