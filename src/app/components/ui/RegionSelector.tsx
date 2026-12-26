"use client";

import { HOSTING_CONTINENTS, HOSTING_REGIONS, type HostingContinent, type HostingRegionDefinition } from "../../../../supabase/functions/_shared/hosting-regions";
import { localizedContinentLabel, localizedRegionLabel } from "@/app/lib/hosting/region-labels";
import { useTranslations } from "@/app/lib/localization/client";
import { tabKeyStep } from "@/app/lib/tab-navigation";

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

type RegionOption = { region: string; available: boolean; /** Set when the viewer asked for a full region. */ request?: object | null };
/** One continent tab and the offered regions it contains. */
type ContinentTab = { id: HostingContinent; regions: string[] };

/** Region keys the website catalog knows, in their given order; only these have a continent and translation. */
export function offeredRegions(regions: readonly RegionOption[] = [], catalog: readonly HostingRegionDefinition[] = HOSTING_REGIONS): string[] {
    return regions.map((entry) => entry.region).filter((region) => catalog.some((entry) => entry.key === region));
}

/** Names a region in the viewer's language. */
export function useRegionLabel() {
    const { t } = useTranslations("servers");
    return (region: string) => localizedRegionLabel(t, region);
}

/** Chooses a region card below continent tabs; full regions can be chosen too, and what that means is up to the caller. */
export function RegionSelector({ regions, catalog = HOSTING_REGIONS, selected, onSelect }: {
    regions: readonly RegionOption[]; catalog?: readonly HostingRegionDefinition[]; selected: string | null; onSelect: (region: string) => void;
}) {
    const { t } = useTranslations("servers");
    const continents = continentTabs(regions, catalog);
    const enabledContinents = continents.flatMap((tab, index) => tab.regions.length ? [index] : []);
    const continent = activeContinent(continents, selected);
    return <fieldset>
        <legend className="sr-only">{t("onboarding.region")}</legend>
        <div role="tablist" aria-label={t("onboarding.continent")} className="flex flex-wrap gap-2">
            {continents.map((item, index) => <button key={item.id} type="button" role="tab"
                id={`continent-tab-${index}`} aria-selected={continent === index} aria-controls={item.regions.length ? "continent-regions" : undefined}
                tabIndex={continent === index ? 0 : -1} disabled={!item.regions.length}
                onClick={() => onSelect(item.regions[0])}
                onKeyDown={(event) => {
                    const step = tabKeyStep(event.key, enabledContinents.indexOf(continent), enabledContinents.length);
                    if (step === null) return;
                    event.preventDefault();
                    const next = enabledContinents[step];
                    onSelect(continents[next].regions[0]);
                    document.getElementById(`continent-tab-${next}`)?.focus();
                }}
                className={`min-h-11 rounded-sm border px-3 py-2 text-sm ${focusRing} disabled:cursor-not-allowed disabled:opacity-45 ${continent === index ? "border-gold bg-gold/10 text-gold" : "border-white/15 text-foreground-muted"}`}>
                {localizedContinentLabel(t, item.id)}{!item.regions.length && <span className="mt-1 block text-[0.65rem]">{t("onboarding.comingSoon")}</span>}
            </button>)}
        </div>
        <div role="tabpanel" id="continent-regions" aria-labelledby={`continent-tab-${continent}`} className="mt-3 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">{regions.filter((region) => continents[continent].regions.some((key) => key === region.region)).map((region) => <label key={region.region} className={`relative flex cursor-pointer items-start gap-2 rounded-sm border p-3 transition-colors hover:border-gold/60 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold ${selected === region.region ? "border-gold bg-gold/10" : "border-white/15 bg-surface"}`}>
            <input type="radio" name="region" value={region.region} checked={selected === region.region} onChange={() => onSelect(region.region)} className="mt-1 size-3.5 shrink-0 accent-gold" />
            <span className="min-w-0"><span className="block text-sm font-medium">{localizedRegionLabel(t, region.region)}</span><span className={`mt-2 block text-xs ${region.available ? "text-emerald-200" : "text-amber-200"}`}>{region.available ? t("onboarding.available") : t("onboarding.full")}{region.request ? ` · ${t("onboarding.requested")}` : ""}</span></span>
        </label>)}</div>
    </fieldset>;
}

/** Groups offered regions into every continent tab; a tab without regions shows "coming soon". */
function continentTabs(regions: readonly RegionOption[], catalog: readonly HostingRegionDefinition[]): ContinentTab[] {
    const continents = new Map(catalog.map((entry) => [entry.key, entry.continent]));
    const offered = offeredRegions(regions, catalog);
    return HOSTING_CONTINENTS.map((id) => ({ id, regions: offered.filter((region) => continents.get(region) === id) }));
}

/** The tab showing the selected region, else the first tab with regions, else the first tab. */
function activeContinent(continents: readonly ContinentTab[], selected: string | null): number {
    const selectedIndex = continents.findIndex((tab) => tab.regions.some((region) => region === selected));
    if (selectedIndex >= 0) return selectedIndex;
    const firstEnabled = continents.findIndex((tab) => tab.regions.length > 0);
    if (firstEnabled >= 0) return firstEnabled;
    return 0;
}
