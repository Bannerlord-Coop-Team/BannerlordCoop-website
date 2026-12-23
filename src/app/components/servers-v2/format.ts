import { useSyncExternalStore } from "react";
import { useTranslations } from "@/app/lib/localization/client";

const subscribe = () => () => undefined;
const viewerTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The viewer's time zone, but UTC on the server and while hydrating. */
export function useTimeZone(): string {
    return useSyncExternalStore(subscribe, viewerTimeZone, () => "UTC");
}

/** Formats dates with a zone label, in the viewer's time zone. */
export function useDateTime() {
    const { date } = useTranslations("server-v2");
    const timeZone = useTimeZone();
    return (value: string | number) => date(value, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone });
}

const MEGABYTE = 1_048_576;
const GIGABYTE = 1_073_741_824;

/** Formats a size in KB, MB or GB in the viewer's language. */
export function useFileSize() {
    const { number } = useTranslations("server-v2");
    return (bytes: number) => {
        if (bytes < MEGABYTE) return number(Math.ceil(bytes / 1_024), { style: "unit", unit: "kilobyte" });
        if (bytes < GIGABYTE) return number(bytes / MEGABYTE, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
        return number(bytes / GIGABYTE, { style: "unit", unit: "gigabyte", maximumFractionDigits: 1 });
    };
}
