import type { TranslationParams } from "@/app/lib/localization/types";
export {
    AI_FAQ_ID,
    CHECKLIST_IDS,
    FAQ_SECTION,
    ONESHOT_SECTION,
    TROUBLESHOOTING_SECTION,
    checklistSections,
    sectionAnchor,
    sectionIds,
    sections,
    sectionsById,
    type Block,
    type Distro,
    type GuideTab,
    type RichSlot,
    type RichText,
    type Section,
} from "./guide-content";
import { AI_FAQ_ID, FAQ_SECTION, ONESHOT_SECTION, sectionIds, sectionsById } from "./guide-content";

/** Manual setup, one task per screen. The one-script path is a shorter list. */
export const MANUAL_STEPS = ["overview", "deps", "steam", "download", "launch", "configure", "firewall", "service", "client", "backups"] as const;
export const SCRIPT_STEPS = ["terminal", "launch", "configure", "client"] as const;
export const WIZARD_STEPS = MANUAL_STEPS;
export type WizardFlow = "manual" | "script";
export type WizardStep = (typeof MANUAL_STEPS)[number] | (typeof SCRIPT_STEPS)[number];

/** The step list for a path. Terminal belongs only to the one-script path. */
export function wizardSteps(flow: WizardFlow = "manual"): readonly WizardStep[] {
    return flow === "script" ? SCRIPT_STEPS : MANUAL_STEPS;
}

/** One-script pages stay on that path. A shared step follows the requested path. */
export function wizardFlowFor(step: string, requested?: string | null): WizardFlow {
    if (requested === "script") return "script";
    if ((SCRIPT_STEPS as readonly string[]).includes(step) && !(MANUAL_STEPS as readonly string[]).includes(step)) return "script";
    return "manual";
}

export type GuideRoute =
    | { view: "start" }
    | { view: "distro" }
    | { view: "done" }
    | { view: "wizard"; step: WizardStep }
    | { view: "manual"; section?: string; openAi?: boolean };

/** Narrows a path segment to a step the wizard actually renders. */
export function isWizardStep(step: string): step is WizardStep {
    return (MANUAL_STEPS as readonly string[]).includes(step) || (SCRIPT_STEPS as readonly string[]).includes(step);
}

/** Previous step, or the completion screen after the last setup step. */
export function wizardNeighbors(step: string, flow: WizardFlow = "manual"): { previous: GuideRoute | null; next: GuideRoute } {
    const steps = wizardSteps(flow);
    const index = steps.indexOf(step as WizardStep);
    const at = index < 0 ? 0 : index;
    const previous = at > 0 ? { view: "wizard" as const, step: steps[at - 1] } : null;
    const next = at >= steps.length - 1 ? { view: "done" as const } : { view: "wizard" as const, step: steps[at + 1] };
    return { previous, next };
}

/** FAQ, the assistant alias, and the completion screen do not ask for a distro. */
export function skipsDistro(route: GuideRoute): boolean {
    if (route.view === "done") return true;
    return route.view === "manual" && (route.section === FAQ_SECTION || route.openAi === true);
}

/** The distro chip is hidden on the menu, the picker, the FAQ, and the completion screen. */
export function showsDistroChip(route: GuideRoute): boolean {
    if (skipsDistro(route)) return false;
    return route.view === "wizard" || route.view === "manual";
}

/** Canonical path for a route. A script-flow wizard step keeps ?flow=script. */
export function routePath(route: GuideRoute, flow?: WizardFlow): string {
    if (route.view === "start") return "/linux";
    if (route.view === "distro") return "/linux/distro";
    if (route.view === "done") return "/linux/done";
    if (route.view === "wizard") {
        const path = `/linux/step/${route.step}`;
        return wizardFlowFor(route.step, flow) === "script" ? `${path}?flow=script` : path;
    }
    if (route.section === FAQ_SECTION) return "/linux/faq";
    if (route.section === ONESHOT_SECTION) return "/linux/script";
    return "/linux/checklist";
}

/** Sends command routes to the picker until a distro is known. */
export function distroRedirectTarget(route: GuideRoute, distroId: string | null, flow?: string | null): string | null {
    if (distroId || route.view === "start" || route.view === "distro" || skipsDistro(route)) return null;
    const resume = routePath(route, flow === "script" ? "script" : undefined);
    return `/linux/distro?resume=${encodeURIComponent(resume)}`;
}

/** A return path is accepted only when it stays on the Linux guide. */
export function safeGuidePath(value: string | null | undefined): string | null {
    if (!value) return null;
    if (value.includes("//") || value.includes("\\") || value.includes("..")) return null;
    const pathOnly = value.split("?")[0].split("#")[0];
    if (pathOnly === "/linux" || pathOnly.startsWith("/linux/")) return value;
    return null;
}

/** Reads a location hash, including the old `#ai` and `#sec/<id>` aliases. */
export function parseRoute(hash: string, ids: ReadonlySet<string> = sectionIds): GuideRoute {
    const raw = hash.replace(/^#/, "");
    if (!raw || raw === "start") return { view: "start" };
    if (raw === "done") return { view: "done" };
    const parts = raw.split("/").map((part) => {
        try {
            return decodeURIComponent(part);
        } catch {
            return part;
        }
    });
    const view = parts[0];
    if (view === "ai") return { view: "manual", section: FAQ_SECTION, openAi: true };
    if (view === "sec" && parts[1] && ids.has(parts[1])) return { view: "manual", section: parts[1] };
    if (view === "distro") return { view: "distro" };
    if (view === "wizard") {
        const step = parts[1] ?? "";
        if (isWizardStep(step)) return { view: "wizard", step };
        if (ids.has(step)) return { view: "manual", section: step };
        return { view: "wizard", step: WIZARD_STEPS[0] };
    }
    if (view === "manual") {
        const section = parts[1];
        if (section && ids.has(section)) return { view: "manual", section };
        return { view: "manual" };
    }
    if (ids.has(view)) return { view: "manual", section: view };
    return { view: "start" };
}

/** Path for a first-generation hash route, or null when the hash is an in-page anchor. */
export function pathForLegacyHash(hash: string): string | null {
    const raw = hash.replace(/^#/, "");
    if (!raw) return null;
    const route = parseRoute(hash);
    if (route.view === "start" && raw !== "start") return null;
    const path = routePath(route);
    return route.view === "manual" && route.openAi ? `${path}#${AI_FAQ_ID}` : path;
}

type Translate = (key: string, params?: TranslationParams) => string;

/** Labels for the wizard footer. nextLabel is the short title of the next screen. */
export function routeLabels(route: GuideRoute, t: Translate, flow: WizardFlow = "manual"): { progress: string; nextLabel: string } {
    if (route.view !== "wizard") return { progress: "", nextLabel: "" };
    const active = wizardFlowFor(route.step, flow);
    const steps = wizardSteps(active);
    const neighbors = wizardNeighbors(route.step, active);
    const index = Math.max(0, steps.indexOf(route.step));
    const progress = t("ui.stepOf", { n: index + 1, total: steps.length });
    const next = neighbors.next;
    const nextLabel = next.view === "wizard" ? t(sectionsById.get(next.step)?.titleKey ?? "ui.finish") : t("ui.finish");
    return { progress, nextLabel };
}
