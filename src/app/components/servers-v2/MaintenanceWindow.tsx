"use client";

import { useTranslations } from "@/app/lib/localization/client";
import { inputClass } from "./styles";

const HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);

/** The time of day of an instant in a time zone, such as "03:00"; empty for none. */
export function timeOfDay(instant: string | null, timeZone: string): string {
    return instant === null ? "" : new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(instant));
}

/** What the API takes for a picked time, such as "03:00"; an empty one turns the window off. */
export function maintenanceRequest(time: string, timeZone: string) {
    return time === "" ? { hour: null } : { hour: Number.parseInt(time, 10), time_zone: timeZone };
}

/** Picks the daily hour, in the viewer's time, in which new versions of the release channel are installed; empty is off. */
export function MaintenanceWindow({ current, value, channel, disabled, onChange }: {
    /** The saved one; set in another time zone, it can begin between two hours. */ current: string; value: string; channel: string; disabled: boolean; onChange: (time: string) => void;
}) {
    const { t, date } = useTranslations("server-v2");
    const times = [...new Set([...HOURS, current])].filter((time) => time !== "").sort();
    // These are the viewer's times already: any day, read and written in UTC, only puts them in their language.
    const label = (time: string) => date(`2026-01-01T${time}Z`, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
    const isPinned = /(?:^|@)sha256:/u.test(channel);
    return <>
        <select aria-label={t("settings.maintenance")} aria-describedby="maintenance-help" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={inputClass}>
            <option value="">{t("settings.maintenanceOff")}</option>
            {times.map((time) => <option key={time} value={time}>{label(time)}</option>)}
        </select>
        <p id="maintenance-help" className="mt-1 text-xs leading-5 text-foreground-muted">{t(isPinned ? "settings.maintenancePinned" : "settings.maintenanceHelp")}</p>
    </>;
}
