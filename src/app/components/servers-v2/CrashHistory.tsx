"use client";

import { History } from "lucide-react";
import type { V2CrashNotice } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { useDateTime } from "./format";
import { Card } from "./ui";

/** Says why the game stopped by itself. */
export function useCrashReason() {
    const { t } = useTranslations("server-v2");
    return ({ reason, mod }: V2CrashNotice) => t(`crash.${reason}`, { mod: mod ?? "" });
}

/** When and why the game stopped by itself, newest first. */
export function CrashHistory({ crashes }: { crashes: V2CrashNotice[] }) {
    const { t, number } = useTranslations("server-v2");
    const when = useDateTime();
    const why = useCrashReason();
    return <Card headingId="crashes-heading" icon={History} flush title={t("crash.history")}>
        {crashes.length === 0 && <p className="px-5 py-4 text-sm text-foreground-muted">{t("crash.none")}</p>}
        {crashes.length > 0 && <ul tabIndex={0} aria-labelledby="crashes-heading" className="max-h-80 divide-y divide-white/10 overflow-y-auto text-sm leading-6 focus-visible:outline-2 focus-visible:outline-gold">
            {crashes.toReversed().map((crash) => <li key={crash.occurred_at} className="grid gap-x-6 px-5 py-3 sm:grid-cols-[13rem_minmax(0,1fr)_auto]">
                <time dateTime={crash.occurred_at} className="text-foreground-muted">{when(crash.occurred_at)}</time>
                <span className="break-words">{why(crash)}{crash.times > 1 && <span className="ml-2 text-foreground-muted">× {number(crash.times)}</span>}</span>
                <span className="text-xs leading-6 text-foreground-muted">{t("crash.exitCode", { code: crash.exit_code })}</span>
            </li>)}
        </ul>}
    </Card>;
}
