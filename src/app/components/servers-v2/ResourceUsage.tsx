import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import type { V2ResourceUsage } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import { useFileSize } from "./format";
import { isAsleep, isRunning, type ServerView } from "./use-server";

/** The processor, memory and disk meters: what the server uses of its own limits, or why that is unknown. */
export function ResourceUsage({ view, className = "" }: { view: ServerView; className?: string }) {
    const { t, number } = useTranslations("server-v2");
    const size = useFileSize();
    const { usage } = view.live;
    const cores = (count: number) => number(count, { maximumFractionDigits: 2 });
    const meters = [
        { name: "cpu", icon: Cpu, use: usage?.cpu, text: ({ used, limit }: V2ResourceUsage) => `${cores(used)} / ${cores(limit)} vCPU` },
        { name: "memory", icon: MemoryStick, use: usage?.memory, text: ({ used, limit }: V2ResourceUsage) => `${size(used)} / ${size(limit)}` },
        { name: "disk", icon: HardDrive, use: usage?.disk, text: ({ used, limit }: V2ResourceUsage) => `${size(used)} / ${size(limit)}` },
    ];

    /** Why a meter has no value; empty while each has one. */
    function missing() {
        if (usage?.cpu && usage.memory && usage.disk) return "";
        if (isAsleep(view.state)) return t("resources.sleeping");
        const isConnecting = usage === null && (view.live.state === "connecting" || view.live.state === "open");
        // CPU use is a rate, so it takes a second reading.
        const needsSecondReading = Boolean(usage?.memory);
        if (isConnecting || needsSecondReading) return t("resources.measuring");
        if (usage?.disk && !isRunning(view.state)) return t("resources.stopped");
        return t("resources.unknown");
    }

    return <section aria-label={t("resources.label")} className={`min-w-0 ${className}`}>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">{meters.map(({ name, icon: Icon, use, text }) =>
            <div key={name} className="relative flex min-h-10 flex-wrap items-center gap-x-2 overflow-hidden rounded-md border border-white/15 bg-white/[0.03] px-3 py-2 text-xs">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-gold" /><span className="font-medium">{t(`resources.${name}`)}</span><span className="ml-auto whitespace-nowrap tabular-nums">{use ? text(use) : "—"}</span>
                {use && <div role="meter" aria-label={t(`resources.${name}`)} aria-valuemin={0} aria-valuemax={use.limit} aria-valuenow={Math.min(use.used, use.limit)} aria-valuetext={text(use)} className="absolute inset-x-0 bottom-0 h-0.5 bg-white/10">
                    <div className="h-full bg-gold transition-[width] motion-reduce:transition-none" style={{ width: `${Math.min(100, 100 * use.used / use.limit)}%` }} /></div>}
            </div>)}
        </div>
        <p className="mt-1.5 text-xs leading-5 text-foreground-muted empty:hidden">{missing()}</p>
    </section>;
}
