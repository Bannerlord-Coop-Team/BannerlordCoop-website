import { useSyncExternalStore } from "react";
import { useTranslations } from "@/app/lib/localization/client";

const subscribe = () => () => undefined;
const viewerTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Formats dates with a zone label: in UTC on the server and while hydrating, then in the viewer's time zone. */
export function useDateTime() {
    const { date } = useTranslations("server-v2");
    const timeZone = useSyncExternalStore(subscribe, viewerTimeZone, () => "UTC");
    return (value: string | number) => date(value, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone });
}

/** Formats a size in KB, MB or GB in the viewer's language. */
export function useFileSize() {
    const { number } = useTranslations("server-v2");
    return (bytes: number) => {
        if (bytes < 1_048_576) return number(Math.ceil(bytes / 1_024), { style: "unit", unit: "kilobyte" });
        const [size, unit] = bytes < 1_073_741_824 ? [bytes / 1_048_576, "megabyte"] : [bytes / 1_073_741_824, "gigabyte"];
        return number(size, { style: "unit", unit, maximumFractionDigits: 1 });
    };
}
