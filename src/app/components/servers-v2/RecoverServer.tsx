"use client";

import { LifeBuoy } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { useDateTime } from "./format";
import { buttonClass } from "./styles";
import { ActionNotice } from "./ui";
import type { ServerView } from "./use-server";

/** Brings a server whose machine is gone back on another one, from its newest backup. */
export function RecoverServer({ view }: { view: ServerView }) {
    const { t } = useTranslations("server-v2");
    const when = useDateTime();
    const { server, status, backups, notices } = view.state;
    const [asking, setAsking] = useState(false);
    const newest = backups?.at(0);

    /** Confirms what is lost before the recovery starts. */
    async function recover(date: string) {
        if (!window.confirm(t("recover.confirm", { name: server.name, date }))) return;
        setAsking(true);
        await view.operate("recover", "recover");
        setAsking(false);
    }

    return <div className="mt-2 space-y-2">
        <p>
            {t(backups?.length === 0 ? "recover.noBackup" : "recover.help")}
            {newest && status?.kind === "HOST_UNREACHABLE" && ` ${t("recover.wait")}`}
        </p>
        {newest && <button type="button" disabled={asking} onClick={() => recover(when(newest.created_at))} className={buttonClass}><LifeBuoy aria-hidden="true" className="size-4" />{t("recover.button")}</button>}
        {notices.recover?.code === "PLACEMENT_CONFLICT" ? <p role="alert" className="text-red-300">{t("recover.tooEarly")}</p> : <ActionNotice view={view} place="recover" />}
    </div>;
}
