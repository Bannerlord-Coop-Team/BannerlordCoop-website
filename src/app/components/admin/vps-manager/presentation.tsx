import type { ReactNode } from "react";
import { formatUsdMicrocents } from "../../../../../supabase/functions/_shared/vps-manager-money";
import type { BillingCycle, HostKeys, Vps } from "@/app/lib/vps-manager/types";

// Small shared renderers for VPS cards: tables, buttons, amounts, the `manual` price label, host keys, the live-polling notice, specs, regions and billing cycles.
export const cellClass = "px-3 py-2";
export const fieldClass = "mt-1 min-h-9 w-full border border-white/15 bg-background px-2 text-xs text-foreground outline-none focus:border-gold";
export const buttonClass = "inline-flex min-h-9 items-center gap-1.5 border border-white/15 px-3 font-label text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-foreground-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";
export const actionButtonClass = "inline-flex min-h-8 items-center gap-1.5 border border-white/15 px-2.5 font-label text-[0.6rem] font-semibold uppercase tracking-[0.1em] text-foreground-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";
export const compactFieldClass = "border border-white/15 bg-background px-2 py-1 text-sm text-foreground";
const UNKNOWN_REGION = "Unknown region";

/** A card's horizontally scrolling table: the column header row, then `children` as its body rows. */
export function CardTable({ columns, children }: { columns: readonly string[]; children: ReactNode }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full min-w-160 text-left text-sm">
                <thead className="border-b border-white/10 font-label text-[0.62rem] uppercase tracking-[0.12em] text-foreground-muted">
                    <tr>{columns.map((column) => <th key={column} className={cellClass}>{column}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-white/10">{children}</tbody>
            </table>
        </div>
    );
}

/** An amount in USD; `manual` marks prices from the manager's config price table (EXP7). */
export function Amount({ microcents, manual = false }: { microcents: number; manual?: boolean }) {
    return (
        <span className="whitespace-nowrap">
            {formatUsdMicrocents(microcents)}
            {manual && <span title="From the VPS Manager price table, not the vendor" className="ml-1 font-label text-[0.58rem] uppercase tracking-[0.1em] text-amber-300">manual</span>}
        </span>
    );
}

/** A host-key scan's keys, marked unverified since they are trusted on first use (ORD5, TRM5). */
export function HostKeyList({ hostKeys }: { hostKeys: HostKeys }) {
    return (
        <div>
            <span className="text-amber-300">Unverified (trust on first use)</span>
            {hostKeys.keys.map((key) => (
                <div key={key.sha256} className="font-mono break-all">{key.sha256}<div className="text-foreground-muted">{key.publicKey}</div></div>
            ))}
        </div>
    );
}

/** A labelled picker of allowlisted image ids, for an order (ORD1) or a reinstall (TRM5). */
export function ImageSelect({ label, imageIds, value, onChange, disabled = false }: {
    label: string; imageIds: readonly string[]; value: string; onChange: (imageId: string) => void; disabled?: boolean;
}) {
    return (
        <label className="text-foreground-muted">{label}
            <select className={fieldClass} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
                {imageIds.map((image) => <option key={image} value={image}>{image}</option>)}
            </select>
        </label>
    );
}

/** Says the card gave up re-reading its live state after `limitMinutes` (UI4); `subject` names what shows its last state. */
export function LivePollingStopped({ subject, limitMinutes }: { subject: string; limitMinutes: number }) {
    return <p role="alert" className="mb-3 text-sm text-amber-300">Stopped re-reading after {limitMinutes} minutes; {subject} show their last state.</p>;
}

/** Notes that a cross-provider total leaves out providers whose expenses have not loaded. */
export function PartialTotalsNote() {
    return <p className="mt-2 text-xs text-foreground-muted">Totals exclude providers whose expenses have not loaded.</p>;
}

/** Summarises vCPU, RAM and disk, leaving out what the vendor does not report; "Unknown" when it reports none. */
export function specsText({ vCpu, ramMiB, diskGiB }: { vCpu: number | null; ramMiB: number | null; diskGiB: number | null }): string {
    const parts = [
        vCpu === null ? null : `${vCpu} vCPU`,
        ramMiB === null ? null : `${Math.round(ramMiB / 1024)} GiB RAM`,
        diskGiB === null ? null : `${diskGiB} GiB disk`,
    ].filter(Boolean);
    return parts.join(" · ") || "Unknown";
}

/** Names a region id from the manager; null means the vendor or invoice gave none. */
export function regionLabel(regionId: string | null): string {
    return regionId ?? UNKNOWN_REGION;
}

/** Describes a VPS's region with its datacenter and country where the vendor reports them. */
export function vpsRegionLabel(region: Vps["region"]): string {
    if (region === null) return UNKNOWN_REGION;
    const detail = [region.datacenter, region.countryCode].filter(Boolean).join(", ");
    return detail ? `${region.id} (${detail})` : region.id;
}

/** Describes a billing cycle such as "month" or "3 months". */
export function cycleLabel(cycle: BillingCycle | null): string {
    if (cycle === null) return "";
    return cycle.count === 1 ? cycle.unit : `${cycle.count} ${cycle.unit}s`;
}

/** Labels a vendor enum value such as `awaiting_payment` or `out_of_stock` as words. */
export function enumLabel(value: string): string {
    return value.replaceAll("_", " ");
}
