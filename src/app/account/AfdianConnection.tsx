import { Check } from "lucide-react";
import { linkAfdianAccount } from "@/app/account/actions";
import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { Translator } from "@/app/lib/localization/types";

/** Renders the Afdian link state and the button that starts (or replaces) the link. */
export function AfdianConnection({ linked, buttonClass, t }: { linked: boolean; buttonClass: string; t: Translator["t"] }) {
    const badgeClass = linked ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-white/15 text-foreground-muted";
    return <section className="p-5 sm:p-6" aria-labelledby="afdian-heading">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 id="afdian-heading" className="font-semibold">Afdian (爱发电)</h3>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${badgeClass}`}>{linked && <Check aria-hidden="true" className="size-3.5" />}{linked ? t("badge.connected") : t("badge.unlinked")}</span></div>
        <p className="mt-3 text-sm leading-6 text-foreground-muted">{linked ? t("afdian.linked") : t("afdian.benefits")}</p>
        <form action={linkAfdianAccount} className="mt-4">
            <LoadingButton pendingText={t("afdian.connectPending")} className={buttonClass}>{linked ? t("afdian.relink") : t("afdian.connect")}</LoadingButton>
        </form>
    </section>;
}
