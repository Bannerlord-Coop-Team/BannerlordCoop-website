import { Globe2, LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { offeredRegions, RegionSelector } from "@/app/components/ui/RegionSelector";
import type { V2RegionCapacity, V2Visibility } from "@/app/lib/control-plane-v2/contract";
import { useTranslations } from "@/app/lib/localization/client";
import type { V2Result } from "./client";
import { inputClass } from "./styles";

/** The release channels the website offers, by their image tag; the first is what a new server gets. */
export const CHANNELS = ["public", "nightly"];
const VISIBILITIES = [{ value: "private", icon: LockKeyhole }, { value: "public", icon: Globe2 }] as const;

/** A dialog's field below its name. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
    return <div><p aria-hidden="true" className="mb-2 font-medium">{label}</p>{children}</div>;
}

/** Names a release channel; a tag without a name is shown as it is. */
export function useChannelLabel() {
    const { t } = useTranslations("server-v2");
    return (channel: string) => CHANNELS.includes(channel) ? t(`channel.${channel}`) : channel;
}

/** Chooses the release channel; `current`, if given, is offered as well. */
export function ChannelField({ value, current, disabled, onChange }: { value: string; current?: string; disabled: boolean; onChange: (channel: string) => void }) {
    const { t } = useTranslations("server-v2");
    const channelLabel = useChannelLabel();
    const channels = current === undefined ? CHANNELS : [...new Set([current, ...CHANNELS])];
    return <select aria-label={t("settings.channel")} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={inputClass}>{channels.map((channel) =>
        <option key={channel} value={channel}>{channelLabel(channel)}</option>)}</select>;
}

/** Chooses whether the server is on the public list, and says what each choice means. */
export function VisibilityField({ value: chosen, disabled, onChange }: { value: V2Visibility; disabled: boolean; onChange: (visibility: V2Visibility) => void }) {
    const { t } = useTranslations("server-v2");
    return <div role="radiogroup" aria-label={t("visibility.label")} className="grid gap-2 sm:grid-cols-2">{VISIBILITIES.map(({ value, icon: Icon }) =>
        <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 hover:border-gold/40 ${chosen === value ? "border-gold/50 bg-gold/5" : "border-white/15"}`}>
            <input type="radio" name="visibility" disabled={disabled} checked={chosen === value} onChange={() => onChange(value)} className="mt-1 accent-gold" />
            <span><span className="flex items-center gap-2 text-sm font-medium"><Icon className={`size-4 ${chosen === value ? "text-gold" : "text-foreground-muted"}`} aria-hidden="true" />{t(`visibility.${value}`)}</span><span className="mt-0.5 block text-xs leading-5 text-foreground-muted">{t(`visibility.${value}Help`)}</span></span>
        </label>)}</div>;
}

/** A Region as the selector takes it. */
function asOption({ region_code, free_slots }: V2RegionCapacity) {
    return { region: region_code, available: free_slots > 0 };
}

/** The chosen Region, or the first with room until one is; undefined when none has room. */
export function chosenRegion(found: V2Result<V2RegionCapacity[]> | null, chosen: string | null): V2RegionCapacity | undefined {
    const regions = found?.ok ? found.data : [];
    const offered = offeredRegions(regions.map(asOption));
    const first = regions.find(({ region_code, free_slots }) => free_slots > 0 && offered.includes(region_code));
    return first && (regions.find(({ region_code }) => region_code === chosen) ?? first);
}

/** Chooses a Region, says so when it is full, or says why there is none to choose. */
export function RegionField({ found, value, none, disabled = false, onChange }: {
    /** Null until loaded. */ found: V2Result<V2RegionCapacity[]> | null; value: V2RegionCapacity | undefined; /** What to say when no Region has room. */ none: string; disabled?: boolean; onChange: (region: string) => void;
}) {
    const { t } = useTranslations("server-v2");
    if (found === null) return <p role="status">{t("move.loading")}</p>;
    if (!found.ok) return <p role="alert" className="text-red-300">{t(`error.${found.code}`)}</p>;
    if (value === undefined) return <p role="status">{none}</p>;
    return <fieldset disabled={disabled}>
        <RegionSelector regions={found.data.map(asOption)} selected={value.region_code} onSelect={onChange} />
        {value.free_slots === 0 && <p role="status" className="mt-2 text-amber-200">{t("move.full")}</p>}
    </fieldset>;
}
