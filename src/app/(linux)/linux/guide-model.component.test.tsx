import { expect, it } from "vitest";
import { FAQ_SECTION, parsePathname, pathForLegacyHash, routeHash, routePath, resolveRoute, safeGuidePath, wizardFlowFor, wizardNeighbors, WIZARD_STEPS } from "./guide-model";

it("maps each view onto its own path", () => {
    expect(routePath({ view: "start" })).toBe("/linux");
    expect(routePath({ view: "distro" })).toBe("/linux/distro");
    expect(routePath({ view: "manual", section: "faq" })).toBe("/linux/faq");
    expect(routePath({ view: "manual" })).toBe("/linux/checklist");
    expect(routePath({ view: "manual", section: "terminal" })).toBe("/linux/script");
    expect(routePath({ view: "wizard", step: "overview" })).toBe("/linux/step/overview");
    expect(parsePathname("/linux/step/overview")).toEqual({ view: "wizard", step: "overview" });
    expect(parsePathname("/linux/step/nope")).toEqual({ view: "start" });
});

it("keeps the FAQ on its route and sends the checklist to the picker", () => {
    expect(resolveRoute({ view: "manual", section: FAQ_SECTION }, null)).toEqual({ view: "manual", section: FAQ_SECTION });
    expect(resolveRoute({ view: "manual", section: FAQ_SECTION, openAi: true }, null).view).toBe("manual");
    expect(resolveRoute({ view: "manual", section: "terminal" }, null)).toEqual({ view: "distro" });
    expect(resolveRoute({ view: "wizard", step: "overview" }, "fedora").view).toBe("wizard");
});

it("walks wizard steps from the overview to the completion screen", () => {
    expect(wizardNeighbors(WIZARD_STEPS[0]).previous).toBeNull();
    expect(wizardNeighbors(WIZARD_STEPS[0]).next).toEqual({ view: "wizard", step: WIZARD_STEPS[1] });
    expect(wizardNeighbors(WIZARD_STEPS[WIZARD_STEPS.length - 1]).next).toEqual({ view: "done" });
});

it.each([
    ["terminal", undefined, "script"] as const,
    ["launch", "script", "script"] as const,
    ["client", "script", "script"] as const,
    ["overview", undefined, "manual"] as const,
])("wizardFlowFor(%s, %s)", (step, requested, expected) => {
    expect(wizardFlowFor(step, requested)).toBe(expected);
});

it.each([
    ["terminal", undefined, { previous: null, next: { view: "wizard" as const, step: "launch" } }],
    ["launch", "script", { previous: { view: "wizard" as const, step: "terminal" }, next: { view: "wizard" as const, step: "configure" } }],
    ["client", "script", { previous: { view: "wizard" as const, step: "configure" }, next: { view: "done" as const } }],
])("wizardNeighbors(%s, %s)", (step, requested, expected) => {
    expect(wizardNeighbors(step, wizardFlowFor(step, requested))).toEqual(expected);
});

it.each([
    ["//evil", null],
    ["/linux/../x", null],
    ["/linux\\step", null],
    ["/de/linux/step/x", null],
    ["/fr/linuxx", null],
    [null, null],
    ["/linux", "/linux"],
    ["/linux/faq", "/linux/faq"],
    ["/linux/step/terminal?flow=script", "/linux/step/terminal?flow=script"],
])("safeGuidePath(%s)", (value, expected) => {
    expect(safeGuidePath(value)).toBe(expected);
});

it.each([
    ["#start", "/linux"],
    ["#distro", "/linux/distro"],
    ["#done", "/linux/done"],
    ["#wizard/overview", "/linux/step/overview"],
    ["#wizard/terminal", "/linux/step/terminal"],
    ["#manual", "/linux/checklist"],
    ["#manual/faq", "/linux/faq"],
    ["#faq", "/linux/faq"],
    ["#sec/terminal", "/linux/script"],
    ["#ai", "/linux/faq#faq-ai-assistant"],
    ["#sec-troubleshooting", null],
    ["#linux-guide", null],
    ["#code-oneshot-ubuntu", null],
    ["", null],
    ["#", null],
])("pathForLegacyHash(%s)", (hash, expected) => {
    expect(pathForLegacyHash(hash)).toBe(expected);
});

it("maps each legacy hash back to the same path", () => {
    const routes = [
        { view: "start" as const },
        { view: "distro" as const },
        { view: "done" as const },
        { view: "wizard" as const, step: "overview" as const },
        { view: "manual" as const },
        { view: "manual" as const, section: FAQ_SECTION },
        { view: "manual" as const, section: "terminal" },
    ];
    for (const route of routes) {
        expect(pathForLegacyHash(routeHash(route))).toBe(routePath(route));
    }
});
