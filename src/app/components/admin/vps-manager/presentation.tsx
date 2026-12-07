import { formatUsdMicrocents } from "@/app/lib/vps-manager/money";
import type { BillingCycle, Vps } from "@/app/lib/vps-manager/types";

// Small shared renderers for VPS cards: amounts, the `manual` price label, regions and billing cycles.
export const tableClass = "w-full min-w-160 text-left text-sm";
export const tableHeadClass = "border-b border-white/10 font-label text-[0.62rem] uppercase tracking-[0.12em] text-foreground-muted";
export const cellClass = "px-3 py-2";

/** An amount in USD; `manual` marks prices from the manager's config price table (EXP7). */
export function Amount({ microcents, manual = false }: { microcents: number; manual?: boolean }) {
    return (
        <span className="whitespace-nowrap">
            {formatUsdMicrocents(microcents)}
            {manual && <span title="From the VPS Manager price table, not the vendor" className="ml-1 font-label text-[0.58rem] uppercase tracking-[0.1em] text-amber-300">manual</span>}
        </span>
    );
}

/** Names a region id from the manager; null means the vendor or invoice gave none. */
export function regionLabel(regionId: string | null): string {
    return regionId ?? "Unknown region";
}

/** Describes a VPS's region with its datacenter and country where the vendor reports them. */
export function vpsRegionLabel(region: Vps["region"]): string {
    if (region === null) return "Unknown region";
    const detail = [region.datacenter, region.countryCode].filter(Boolean).join(", ");
    return detail ? `${region.id} (${detail})` : region.id;
}

/** Describes a billing cycle such as "month" or "3 months". */
export function cycleLabel(cycle: BillingCycle | null): string {
    if (cycle === null) return "";
    return cycle.count === 1 ? cycle.unit : `${cycle.count} ${cycle.unit}s`;
}
