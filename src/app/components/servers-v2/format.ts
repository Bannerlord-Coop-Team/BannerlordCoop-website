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

/** Formats a file size in KB or MB in the viewer's language. */
export function useFileSize() {
    const { number } = useTranslations("server-v2");
    return (bytes: number) => bytes < 1_048_576
        ? number(Math.ceil(bytes / 1_024), { style: "unit", unit: "kilobyte" })
        : number(bytes / 1_048_576, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
}

/** Readable text for an API code without a translation, such as `us-east`. */
export function readableCode(code: string): string {
    return code.split("-").map((part) => part.length <= 2 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
