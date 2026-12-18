import type { ReactNode } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { advancedStartCatalog } from "../../../../supabase/functions/_shared/advanced-start-catalog";
import { advancedStartAvailableSince, type AdvancedStart } from "../../../../supabase/functions/_shared/managed-server-configuration";

type StartKey = keyof AdvancedStart;
type Slot = "toggle" | "fallback" | "beforeResume" | "naval" | "siblings" | "ship";
// Places every catalog option in the form; a new catalog key fails typecheck until it is placed here.
const START_SLOTS = {
    enabled: "toggle", default: "fallback", outlaw: "fallback", beggar: "fallback",
    trader: "beforeResume", mercenary: "beforeResume", vassal: "beforeResume", king: "beforeResume",
    fleetAdmiral: "naval", merchantVenturer: "naval", maxSiblings: "siblings", personalShip: "ship",
} satisfies Record<StartKey, Slot>;

// Sets whether starts are offered. A disabled number input cannot be corrected, so turning starts off
// restores the saved sibling limit when the draft one is invalid.
export function withStartsEnabled(starts: AdvancedStart, enabled: boolean, saved: AdvancedStart, siblingsInvalid: boolean): AdvancedStart {
    if (enabled || !siblingsInvalid) return { ...starts, enabled };
    return { ...starts, enabled, maxSiblings: saved.maxSiblings };
}

// Whether an edit changes start choices on a build that cannot apply them.
export function changesUnsupportedStarts(next: AdvancedStart, saved: AdvancedStart, supported: boolean): boolean {
    return !supported && advancedStartCatalog.options.some(({ key }) => next[key] !== saved[key]);
}

type AdvancedStartFieldsetProps<F extends { key: StartKey }> = {
    title: string; fields: readonly F[]; starts: AdvancedStart; warSails: boolean; supported: boolean; editable: boolean;
    renderField: (field: F) => ReactNode;
};

// Lays out the start options by when players choose them; naval choices need a War Sails campaign.
export function AdvancedStartFieldset<F extends { key: StartKey }>({ title, fields, starts, warSails, supported, editable, renderField }: AdvancedStartFieldsetProps<F>) {
    const { t } = useTranslations("managed-server");
    const slot = (name: Slot) => fields.filter((field) => START_SLOTS[field.key] === name).map((field) => renderField(field));
    if (!supported) return <fieldset disabled={!editable} className="min-w-0">
        <legend className="text-sm font-semibold">{title}</legend>
        <p className="mt-2 text-sm text-foreground-muted">{t("advancedStart.requires", { version: advancedStartAvailableSince })}</p>
    </fieldset>;
    return <fieldset disabled={!editable} className="min-w-0">
        <legend className="text-sm font-semibold">{title}</legend>
        <div className="mt-3 space-y-4 rounded-md border border-white/10 bg-white/[0.02] p-4">
            {slot("toggle")}
            <fieldset disabled={!starts.enabled} className="min-w-0 space-y-4 [&_label:has(:disabled)]:text-foreground-muted">
                <div className="grid gap-3 sm:grid-cols-3">{slot("fallback")}</div>
                <p className="text-xs leading-5 text-foreground-muted">{t("advancedStart.fallback")}</p>
                <fieldset className="min-w-0 border-t border-white/10 pt-3">
                    <legend className="pr-2 text-xs font-semibold text-foreground-muted">{t("advancedStart.beforeResume")}</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {slot("beforeResume")}
                        <fieldset disabled={!warSails} className="col-span-full grid min-w-0 gap-3 sm:grid-cols-2">
                            <legend className="mb-2 text-xs text-foreground-muted">{t("advancedStart.naval")}</legend>
                            {slot("naval")}
                        </fieldset>
                    </div>
                </fieldset>
                <div className="grid items-start gap-4 border-t border-white/10 pt-3 sm:grid-cols-2">
                    {slot("siblings")}
                    <fieldset disabled={!warSails} className="min-w-0">{slot("ship")}</fieldset>
                </div>
            </fieldset>
        </div>
    </fieldset>;
}
