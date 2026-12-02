import { useId, type ReactNode } from "react";
import type { Translator } from "@/app/lib/localization/types";
import type { RichSlot, RichText } from "./guide-content";
import type { GuideCtx } from "./guide-ctx";

/** A glossary term button and its popover, sized in CSS and placed by the terms script. */
export function TermPopover({ idPart, label, title, definition, detail }: { idPart: string; label: ReactNode; title: ReactNode; definition: ReactNode; detail?: ReactNode }) {
    const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
    const popoverId = `linux-term-${idPart}-${uid}`;
    return (
        <span className="linux-keep">
            <button
                type="button"
                id={`linux-term-btn-${popoverId}`}
                className="linux-term-btn cursor-help border-0 bg-transparent p-0 font-inherit text-inherit underline decoration-dotted decoration-gold underline-offset-[3px]"
                aria-controls={popoverId}
                popoverTarget={popoverId}
                popoverTargetAction="show"
                data-term=""
            >
                {label}
            </button>
            <span
                id={popoverId}
                popover="auto"
                role="dialog"
                tabIndex={-1}
                aria-labelledby={`${popoverId}-title`}
                className="linux-term fixed z-40 max-w-[min(22rem,calc(100vw-24px))] rounded-lg border border-gold/45 bg-[#11120e] p-3 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_10px_28px_rgba(0,0,0,0.4)]"
            >
                <span id={`${popoverId}-title`} className="mb-1 block font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold">{title}</span>
                <span className="block">{definition}</span>
                {detail ? <span className="mt-2 block">{detail}</span> : null}
            </span>
        </span>
    );
}

/** Renders one named slot: a term, a code chip, a link, or emphasis. */
function renderSlot(slot: RichSlot, ctx: GuideCtx, name: string): ReactNode {
    const { t, rich } = ctx;
    switch (slot.t) {
        case "code":
            return <code className="font-mono">{slot.k ? t(slot.k) : slot.v ?? ""}</code>;
        case "term": {
            const label = t(slot.labelKey ?? slot.termKey);
            return <TermPopover idPart={`${name}-${slot.termKey}`} label={label} title={label} definition={t(slot.defKey)} />;
        }
        case "a":
            return <a href={slot.href} className="underline">{slot.slots ? rich(slot.key, slotEntries(slot.slots, ctx)) : t(slot.key)}</a>;
        case "strong":
            return <strong>{slot.slots ? rich(slot.key, slotEntries(slot.slots, ctx)) : t(slot.key)}</strong>;
        case "em":
            return <em>{slot.slots ? rich(slot.key, slotEntries(slot.slots, ctx)) : t(slot.key)}</em>;
        default: {
            const unreachable: never = slot;
            throw new Error(`Unknown slot: ${JSON.stringify(unreachable)}`);
        }
    }
}

/** Builds the slot map `rich()` interpolates into a complete message. */
function slotEntries(slots: Record<string, RichSlot>, ctx: GuideCtx): Record<string, ReactNode> {
    return Object.fromEntries(Object.entries(slots).map(([name, slot]) => [name, renderSlot(slot, ctx, name)]));
}

/** Renders one complete translated message, with named slots in translation order. */
export function StaticRich({ text, ctx }: { text: RichText; ctx: GuideCtx }) {
    if (!text.slots || !Object.keys(text.slots).length) return <>{ctx.t(text.key)}</>;
    return <>{ctx.rich(text.key, slotEntries(text.slots, ctx))}</>;
}

/** Plain-text form of a rich message, used by the Markdown export. */
export function richPlain(text: RichText, t: Translator["t"]): string {
    const slots: Record<string, string> = {};
    for (const [name, slot] of Object.entries(text.slots ?? {})) {
        slots[name] = slotPlain(slot, t);
    }
    return t(text.key, slots);
}

/** Plain-text form of one slot, so Markdown still includes terms and code. */
function slotPlain(slot: RichSlot, t: Translator["t"]): string {
    switch (slot.t) {
        case "code":
            return `\`${slot.k ? t(slot.k) : slot.v ?? ""}\``;
        case "term":
            return t(slot.labelKey ?? slot.termKey);
        case "a":
            return `[${slot.slots ? richPlain({ key: slot.key, slots: slot.slots }, t) : t(slot.key)}](${slot.href})`;
        case "strong":
            return `**${slot.slots ? richPlain({ key: slot.key, slots: slot.slots }, t) : t(slot.key)}**`;
        case "em":
            return `*${slot.slots ? richPlain({ key: slot.key, slots: slot.slots }, t) : t(slot.key)}*`;
        default: {
            const unreachable: never = slot;
            throw new Error(`Unknown slot: ${JSON.stringify(unreachable)}`);
        }
    }
}
