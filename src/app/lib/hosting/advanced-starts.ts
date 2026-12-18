import type { Translator } from "@/app/lib/localization/types";
import { supportsVersion } from "./build-version";
import { advancedStartCatalog } from "../../../../supabase/functions/_shared/advanced-start-catalog";
import { advancedStartAvailableSince, hasStartOverrides, isValidStartValue, type AdvancedStart } from "../../../../supabase/functions/_shared/managed-server-configuration";

const STARTS_TOGGLE = "enabled" satisfies keyof AdvancedStart;

// Whether a build can apply start options; one with no recognizable version cannot.
export function supportsAdvancedStarts(installedVersion: string | null | undefined): boolean {
    return supportsVersion(installedVersion, advancedStartAvailableSince, { allowUnknown: false });
}

// Names the build start options need.
export function advancedStartRequirement(t: Translator["t"]): string {
    return t("advancedStart.requires", { version: advancedStartAvailableSince });
}

// Names one start option; review lists and the editor share it.
export function advancedStartLabel(key: string, t: Translator["t"]): string {
    return t(`advancedStart.${key}`);
}

// Explains why ControlPlane refuses a gameplay write carrying these starts to this build, or null when it accepts them.
// Older and unknown builds reject even previously saved overrides.
export function advancedStartRefusal(installedVersion: string | null | undefined, starts: AdvancedStart, t: Translator["t"]): string | null {
    if (!hasStartOverrides(starts) || supportsAdvancedStarts(installedVersion)) return null;
    return advancedStartRequirement(t);
}

// Applies one form edit to the starts; the toggle goes through withStartsEnabled so a disabled number stays valid.
export function withStartEdit(starts: AdvancedStart, key: string, value: unknown, saved: AdvancedStart): AdvancedStart {
    if (key === STARTS_TOGGLE) return withStartsEnabled(starts, value === true, saved);
    return { ...starts, [key]: value };
}

// Sets whether starts are offered. Turning them off restores each saved number its disabled input could no longer correct.
function withStartsEnabled(starts: AdvancedStart, enabled: boolean, saved: AdvancedStart): AdvancedStart {
    const next = { ...starts, enabled };
    if (enabled) return next;
    for (const option of advancedStartCatalog.options) {
        if (option.type === "integer" && !isValidStartValue(option, starts[option.key])) next[option.key] = saved[option.key];
    }
    return next;
}
