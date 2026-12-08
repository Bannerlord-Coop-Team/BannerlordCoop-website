import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RunnerOnboardingStatus } from "./RunnerOnboardingStatus";

const mocks = vi.hoisted(() => ({ request: vi.fn(), session: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/lib/control-plane/client", () => ({ requestControlPlaneAdmin: mocks.request }));
vi.mock("@/app/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ auth: { getSession: mocks.session } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

let container: HTMLDivElement;
let root: Root;
type RunnerProps = ComponentProps<typeof RunnerOnboardingStatus>;
type RunnerUpdate = NonNullable<RunnerProps["update"]>;

beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

it("keeps the current-runner control visible without expanded metadata", async () => {
    await renderRunner({ targetSourceCommit: "current-source", runningServers: 2 });
    const button = actionButton("Runner current");
    expect(button.disabled).toBe(true);
    expect(container.textContent).not.toContain("Runner Active");
    expect(container.textContent).not.toContain("current-sour");
});

it("offers the same compact control for an actionable update", async () => {
    await renderRunner({ targetSourceCommit: "new-source", runningServers: 0 });
    expect(actionButton("Update runner").disabled).toBe(false);
});

it("sends the host row's provider with a runner update", async () => {
    mocks.session.mockResolvedValue({ data: { session: { access_token: "test-token" } } });
    mocks.request.mockResolvedValue({});
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderRunner({ targetSourceCommit: "new-source", runningServers: 0 });
    await act(async () => actionButton("Update runner").click());
    confirm.mockRestore();
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
        operation: "update-vps-runner",
        input: expect.objectContaining({ provider: "contabo-vps", serviceName: "host-a" }),
    }));
});

it("preserves the stopped-server gate in compact mode", async () => {
    await renderRunner({ targetSourceCommit: "new-source", runningServers: 1 });
    expect(actionButton("Stop servers first").disabled).toBe(true);
});

it("keeps the status region mounted from enrolment through slot growth failure", async () => {
    const props = { targetSourceCommit: "new-source", runningServers: 1 };
    await renderRunner({ ...props, onboarding: null });
    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Not onboarded");
    await renderRunner(props);
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toBe("succeeded");
    await renderRunner({ ...props, onboarding: {
        state: "succeeded", progressStage: "growth-failed", errorCode: "runner_cpu_burst_preflight_failed",
        sourceCommit: "current-source", updatedAt: "2026-12-05T08:10:46Z",
    } });
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toContain("Slot growth failed");
    expect(status?.textContent).toContain("runner_cpu_burst_preflight_failed");
    expect(status?.querySelector("button")).toBeNull();
});

it.each([true, false])("shows failed slot growth and a later staged revision separately (compact=%s)", async compact => {
    await renderRunner({ compact, targetSourceCommit: "new-source", runningServers: 1,
        onboarding: { state: "succeeded", progressStage: "growth-failed", errorCode: "runner_cpu_burst_preflight_failed",
            sourceCommit: "current-source", updatedAt: "2026-12-05T08:10:46Z" },
        update: { state: "succeeded", progressStage: "isolated-revision-materialized", errorCode: null,
            targetSourceCommit: "new-source", priorSourceCommit: "current-source", updatedAt: "2026-12-06T04:34:35Z" } });
    const badges = [...container.querySelectorAll("span[title]")].map(element => element.textContent);
    expect(badges).toEqual(["Slot growth failed", "staged"]);
    expect(container.textContent).toContain("runner_cpu_burst_preflight_failed");
    expect(actionButton("Stop servers first").disabled).toBe(true);
});

it.each([
    [true, "failed", "runner_isolated_rolled_back", "settled"],
    [false, "failed", "runner_isolated_applied_recovered", "settled"],
    [true, "failed", "runner_update_not_applied", "settled"],
    [false, "failed", "runner_isolated_applied_recovery_incomplete", "failed"],
    [true, "failed", "runner_update_native_owner_template_incompatible", "failed"],
    [true, "settled", "runner_isolated_rolled_back", "unknown"],
] as const)("shows the outcome in the badge (compact=%s, wire state=%s, %s)", async (compact, state, errorCode, badge) => {
    await renderRunner({ compact, targetSourceCommit: "new-source", runningServers: 1,
        update: { state: state as RunnerUpdate["state"], progressStage: "failed", errorCode,
            targetSourceCommit: "new-source", priorSourceCommit: "current-source", updatedAt: "2026-09-10T18:00:00.000Z" } });
    const updateBadge = [...container.querySelectorAll("span[title]")].find(element => element.textContent === badge);
    expect(updateBadge).toBeDefined();
    expect(container.textContent).toContain(errorCode);
    expect(container.querySelector(".text-red-200") !== null).toBe(badge === "failed");
    if (!compact) expect(container.textContent?.includes("Failed")).toBe(badge === "failed");
    expect(actionButton("Stop servers first").disabled).toBe(true);
});

it.each([
    ["queued", "queued", "waiting for the fleet worker", true],
    ["running", "running", "being updated transactionally", true],
    ["retry-wait", "retry-wait", "resume after backoff", true],
    ["succeeded", "succeeded", "Every isolated slot passed", false],
    ["failed", "failed", "Inspect the error code", false],
    ["settled", "unknown", "unrecognized runner update state", false],
    ["future-state", "unknown", "unrecognized runner update state", false],
    ["constructor", "unknown", "unrecognized runner update state", false],
] as const)("classifies wire state %s and preserves the update button gate", async (state, label, explanation, pending) => {
    await renderRunner({ compact: false, targetSourceCommit: "new-source", runningServers: 0,
        update: { state: state as RunnerUpdate["state"], progressStage: "switching-runner",
            errorCode: state === "failed" ? "runner_isolated_applied_recovery_incomplete" : "runner_isolated_rolled_back",
            targetSourceCommit: "new-source", priorSourceCommit: "current-source", updatedAt: "2026-09-10T18:00:00.000Z" } });
    const badge = [...container.querySelectorAll("span[title]")].find(element => element.getAttribute("title")?.includes(explanation));
    expect(badge?.textContent).toBe(label);
    expect(container.textContent?.includes("Switching Runner")).toBe(label !== "unknown");
    expect(actionButton(pending ? "Updating" : "Update runner").disabled).toBe(pending);
});

async function renderRunner({ targetSourceCommit, runningServers, compact = true, update = null,
    onboarding = { state: "succeeded", progressStage: "runner-active", errorCode: null, sourceCommit: "current-source", updatedAt: "2026-09-10T18:00:00.000Z" } }:
    Pick<RunnerProps, "targetSourceCommit" | "runningServers"> & Partial<Pick<RunnerProps, "compact" | "onboarding" | "update">>) {
    await act(async () => root.render(<RunnerOnboardingStatus
        compact={compact}
        provider="contabo-vps"
        serviceName="host-a"
        runningServers={runningServers}
        targetSourceCommit={targetSourceCommit}
        onboarding={onboarding}
        update={update}
    />));
}

function actionButton(text: string) {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === text);
    expect(button, text).toBeDefined();
    return button!;
}


it("uses the parent live refresh after a mutation and leaves polling to it", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    mocks.session.mockResolvedValue({ data: { session: { access_token: "test-token" } } });
    mocks.request.mockResolvedValue({});
    try {
        await act(async () => root.render(<RunnerOnboardingStatus
            provider="ovhcloud-vps" serviceName="host-a" runningServers={0} targetSourceCommit="new-source"
            onboarding={null} update={null} onRefresh={refresh}
        />));
        await act(async () => actionButton("Onboard runner").click());
        expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
            operation: "onboard-vps-host",
            input: { provider: "ovhcloud-vps", serviceName: "host-a", mode: "enroll" },
        }));
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(mocks.refresh).not.toHaveBeenCalled();
        await act(async () => root.render(<RunnerOnboardingStatus
            provider="ovhcloud-vps" serviceName="host-a" runningServers={0} targetSourceCommit="new-source"
            onboarding={{ state: "running", progressStage: "runner-installing", errorCode: null, sourceCommit: null, updatedAt: "2026-09-10T18:00:00.000Z" }}
            update={null} onRefresh={refresh}
        />));
        await act(async () => vi.advanceTimersByTimeAsync(15_000));
        expect(mocks.refresh).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
        vi.useRealTimers();
    }
});

it.each([true, false])("shows a decommission paused by the switch as a waiting state, not an error: compact=%s", async (compact) => {
    await act(async () => root.render(<RunnerOnboardingStatus
        compact={compact} onRefresh={vi.fn()}
        provider="ovhcloud-vps" serviceName="host-a" runningServers={0} targetSourceCommit={null}
        onboarding={{ state: "retry-wait", progressStage: "slot-decommission-paused", errorCode: "slot_decommission_disabled", sourceCommit: null, updatedAt: "2026-10-22T09:00:00.000Z" }}
        update={null}
    />));
    const meaning = "Decommission paused: the dynamic slot capacity switch is off. The host takes no new servers until it is switched on again.";
    expect(container.textContent).toContain("Slot Decommission Paused");
    expect(container.textContent).toContain(meaning);
    expect(container.querySelector(".text-red-200")).toBeNull();
    expect(container.querySelector('[title="slot_decommission_disabled"]')?.textContent).toBe(meaning);
    expect(container.querySelector("span[title]")?.getAttribute("title")).toBe(meaning);
});

it("still shows any other onboarding error code as an error", async () => {
    await act(async () => root.render(<RunnerOnboardingStatus
        compact onRefresh={vi.fn()}
        provider="ovhcloud-vps" serviceName="host-a" runningServers={0} targetSourceCommit={null}
        onboarding={{ state: "failed", progressStage: "slot-decommission-kept-slot-1", errorCode: "slot_decommission_kept_game_newly_failed", sourceCommit: null, updatedAt: "2026-10-22T09:00:00.000Z" }}
        update={null}
    />));
    expect([...container.querySelectorAll("p.text-red-200")].map((line) => line.textContent)).toEqual(["slot_decommission_kept_game_newly_failed"]);
    expect(container.textContent).not.toContain("Decommission paused");
});
