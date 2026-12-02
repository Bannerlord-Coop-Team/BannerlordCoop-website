import { expect, it } from "vitest";
import { FAQ_SECTION, distroRedirectTarget, pathForLegacyHash, routePath, safeGuidePath, TROUBLESHOOTING_SECTION, sectionAnchor, wizardFlowFor, wizardNeighbors, WIZARD_STEPS } from "./guide-model";

it("maps each view onto its own path", () => {
    expect(routePath({ view: "start" })).toBe("/linux");
    expect(routePath({ view: "distro" })).toBe("/linux/distro");
    expect(routePath({ view: "manual", section: "faq" })).toBe("/linux/faq");
    expect(routePath({ view: "manual" })).toBe("/linux/checklist");
    expect(routePath({ view: "manual", section: "terminal" })).toBe("/linux/script");
    expect(routePath({ view: "wizard", step: "overview" })).toBe("/linux/step/overview");
    expect(routePath({ view: "wizard", step: "launch" }, "script")).toBe("/linux/step/launch?flow=script");
    expect(routePath({ view: "wizard", step: "terminal" })).toBe("/linux/step/terminal?flow=script");
    expect(sectionAnchor(TROUBLESHOOTING_SECTION)).toBe("sec-troubleshooting");
});

it.each([
    [{ view: "manual" as const, section: FAQ_SECTION }, null, null, null],
    [{ view: "manual" as const, section: FAQ_SECTION, openAi: true }, null, null, null],
    [{ view: "start" as const }, null, null, null],
    [{ view: "distro" as const }, null, null, null],
    [{ view: "done" as const }, null, null, null],
    [{ view: "wizard" as const, step: "overview" as const }, "fedora", undefined, null],
    [{ view: "manual" as const, section: "terminal" }, null, undefined, "/linux/distro?resume=%2Flinux%2Fscript"],
    [{ view: "wizard" as const, step: "overview" as const }, null, undefined, "/linux/distro?resume=%2Flinux%2Fstep%2Foverview"],
    [{ view: "wizard" as const, step: "launch" as const }, null, "script", "/linux/distro?resume=%2Flinux%2Fstep%2Flaunch%3Fflow%3Dscript"],
    [{ view: "wizard" as const, step: "terminal" as const }, null, undefined, "/linux/distro?resume=%2Flinux%2Fstep%2Fterminal%3Fflow%3Dscript"],
] as const)("distroRedirectTarget returns a picker path only when a command route has no distro (%j, %s, %s)", (route, distroId, flow, expected) => {
    expect(distroRedirectTarget(route, distroId, flow)).toBe(expected);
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
])("wizardFlowFor keeps a step on the requested path (%s, %s)", (step, requested, expected) => {
    expect(wizardFlowFor(step, requested)).toBe(expected);
});

it.each([
    ["terminal", undefined, { previous: null, next: { view: "wizard" as const, step: "launch" } }],
    ["launch", "script", { previous: { view: "wizard" as const, step: "terminal" }, next: { view: "wizard" as const, step: "configure" } }],
    ["client", "script", { previous: { view: "wizard" as const, step: "configure" }, next: { view: "done" as const } }],
])("wizardNeighbors walks the path for a step (%s, %s)", (step, requested, expected) => {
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
])("a return path is accepted only when it stays on /linux (%s)", (value, expected) => {
    expect(safeGuidePath(value)).toBe(expected);
});

it.each([
    ["#start", "/linux"],
    ["#distro", "/linux/distro"],
    ["#done", "/linux/done"],
    ["#wizard/overview", "/linux/step/overview"],
    ["#wizard/terminal", "/linux/step/terminal?flow=script"],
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
])("pathForLegacyHash maps a first-generation hash onto its path route (%s)", (hash, expected) => {
    expect(pathForLegacyHash(hash)).toBe(expected);
});
