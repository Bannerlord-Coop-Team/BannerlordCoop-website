"use client";

import { FlaskConical, Puzzle, RefreshCw, Upload } from "lucide-react";
import { useTranslations } from "@/app/lib/localization/client";
import { buttonClass, emptyClass, primaryButtonClass } from "./styles";
import { Card, NotAvailableYet } from "./ui";

/** The mods tab: the game server ignores uploaded mods today, so nothing here is connected. */
export function ModsPanel() {
    const { t } = useTranslations("server-v2");
    return <Card headingId="mods-heading" icon={Puzzle} title={t("mods.title")}
        description={<span className="flex items-center gap-1.5"><FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />{t("mods.experimental")}</span>}
        actions={<NotAvailableYet compact className="flex-wrap gap-2">
            <button type="button" className={buttonClass}><RefreshCw className="size-4" aria-hidden="true" />{t("mods.refresh")}</button>
            <button type="button" className={primaryButtonClass}><Upload className="size-4" aria-hidden="true" />{t("mods.upload")}</button>
        </NotAvailableYet>}>
        <NotAvailableYet className={emptyClass} />
    </Card>;
}
