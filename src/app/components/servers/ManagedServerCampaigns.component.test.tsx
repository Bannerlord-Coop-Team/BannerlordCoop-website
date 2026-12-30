import { createTranslator } from "@/app/lib/localization/translator";
import { campaignResetStatusMessage } from "@/app/lib/hosting/campaign-reset-messages";
import { getMyServerFiles } from "@/app/lib/hosting/server-files";
import { createMyServersHandler } from "../../../../supabase/functions/_shared/my-servers";
import { CAMPAIGN_RESET_RUNNER_UPDATE_INSTRUCTION } from "../../../../supabase/functions/_shared/server-campaign-contract";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ManagedServerMods } from "./ServerModsPanel";
import { ServerManagementWorkspace } from "./ServerManagementWorkspace";
import { sampleOwnerMod, sampleServerMods } from "./ServerModsPanel.test-utils";
import { ManagedServerCampaigns } from "./ManagedServerCampaigns";
import { TestLocalization, serverTestMessages } from "./ManagedServerLocalization.test-utils";
import { DEFAULT_MANAGED_SERVER_CONFIGURATION } from "../../../../supabase/functions/_shared/managed-server-configuration";
import type { OwnerFileStatus } from "../../../../supabase/functions/_shared/server-file-contract";
const runnerUpdateMessage = campaignResetStatusMessage({ serverId: "server", jobId: "job", state: "failed", errorCode: "agent_capability_unavailable", instruction: CAMPAIGN_RESET_RUNNER_UPDATE_INSTRUCTION }, createTranslator("en", serverTestMessages["managed-server"]).t);

const mocks = vi.hoisted(() => ({ mods: vi.fn(), list: vi.fn(), change: vi.fn(), resetStatus: vi.fn(), deleteSave: vi.fn(), deletionStatus: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/lib/hosting/server-mods-transport", () => ({ createBrowserServerModCatalog: () => ({ listServerMods: mocks.mods }) }));
vi.mock("next/navigation", () => { const router = { refresh: mocks.refresh }; return { useRouter: () => router }; });
vi.mock("@/app/servers/managed-server-campaign-actions", () => ({ listManagedServerCampaigns: mocks.list, changeManagedServerCampaign: mocks.change, readManagedServerCampaignReset: mocks.resetStatus }));
vi.mock("@/app/servers/managed-server-save-actions", () => ({ deleteManagedServerSave: mocks.deleteSave, readManagedServerSaveDeletion: mocks.deletionStatus }));

const serverId = "11111111-1111-4111-8111-111111111111";
const defaultId = "22222222-2222-4222-8222-222222222222";
const importedId = "33333333-3333-4333-8333-333333333333";
const freshId = "44444444-4444-4444-8444-444444444444";
const stopped: OwnerFileStatus = { serverId, updatedAt: "2026-10-02T12:00:00.000Z", operationState: "stopped", observedGameState: "stopped",
    activeSave: { saveId: defaultId, displayName: "Default New Game" }, managedConfig: DEFAULT_MANAGED_SERVER_CONFIGURATION };
const campaigns = { serverId, updatedAt: stopped.updatedAt, activeSaveId: defaultId, items: [
    { saveId: defaultId, displayName: "Default New Game", byteSize: 6_144_000, createdAt: "2026-09-30T00:00:00.000Z", lastUsedAt: null, importedBy: "system" as const },
    { saveId: importedId, displayName: "Imported Campaign", byteSize: 9_000_000, createdAt: "2026-10-01T00:00:00.000Z", lastUsedAt: null, importedBy: "owner" as const },
] };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.useFakeTimers(); vi.resetAllMocks();
    if (!globalThis.localStorage) {
        const values = new Map<string, string>();
        vi.stubGlobal("localStorage", { clear: () => values.clear(), getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) });
    }
    localStorage.clear();
    mocks.deletionStatus.mockResolvedValue({ ok: false, message: "Deletion status unavailable." });
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
    mocks.list.mockResolvedValue({ ok: true, campaigns });
    mocks.resetStatus.mockResolvedValue({ ok: true, status: { serverId, jobId: freshId, state: "queued", errorCode: null, instruction: null }, message: "Preparing your fresh campaign. This takes about a minute…" });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.clearAllTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });
async function render(status: OwnerFileStatus | null = stopped, canDelete = false) {
    await act(async () => root.render(<TestLocalization><ManagedServerCampaigns userId="owner" serverId={serverId} status={status} canDelete={canDelete} /></TestLocalization>));
    await act(async () => vi.advanceTimersByTimeAsync(0));
}
function button(label: string) { const found = [...container.querySelectorAll("button")].find((el) => el.textContent === label); if (!found) throw Error(`Missing button ${label}`); return found; }
function dialog() { return container.querySelector("dialog")!; }

it("only compares campaigns with confirmed Mods tab reads and never queues one for Save & config", async () => {
    const modIds = ["forestguard", "red riders", "banners", "archers", "Bannerlord.Harmony"];
    const items = [campaigns.items[0], { ...campaigns.items[1], modIds }];
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, items } });
    mocks.mods.mockResolvedValueOnce({ mods: sampleServerMods([sampleOwnerMod("ForestGuard"), sampleOwnerMod("Red Riders", { enabled: false }),
        sampleOwnerMod("Banners", { enabled: false, runsOn: "players" })]) });
    await act(async () => root.render(<TestLocalization><ServerManagementWorkspace name="Test" summary="" initialSection="Save & config">
        <ManagedServerCampaigns userId="owner" serverId={serverId} status={stopped} />
        <ManagedServerMods serverId={serverId} canManage />
    </ServerManagementWorkspace></TestLocalization>));
    expect(container.textContent).toContain("Mods at import · forestguard, red riders, banners, archers, Bannerlord.Harmony");
    expect(container.textContent).not.toContain("may not load");
    expect(mocks.mods).not.toHaveBeenCalled();
    const click = async (label: string) => { await act(async () => button(label).click()); };
    await click("Mods");
    await click("Save & config");
    const lines = [...container.querySelectorAll("p")].map(p => p.textContent);
    expect(lines).toContain("Missing on this server · archers");
    expect(lines).toContain("Disabled on this server · Red Riders");
    expect(lines).toContain("Players only · Banners");
    expect(container.textContent).toContain("may not load without these mods");
    expect(button("Use this campaign").disabled).toBe(false);
    await click("Refresh list");
    expect(container.textContent).not.toContain("may not load");
    expect(container.textContent).toContain("Mods at import · forestguard, red riders, banners, archers, Bannerlord.Harmony");
    expect(container.textContent).toContain("Mods → Refresh");
    expect(mocks.mods).toHaveBeenCalledTimes(1);
    mocks.mods.mockResolvedValueOnce({ mods: sampleServerMods(modIds.slice(0, 4).map(id => sampleOwnerMod(id))) });
    await click("Mods");
    await click("Refresh");
    await click("Save & config");
    expect(container.textContent).not.toContain("may not load");
    expect(container.textContent).not.toContain("Mods → Refresh");
    expect(mocks.mods).toHaveBeenCalledTimes(2);
});

it("lists campaigns with the selection marked and enables changes after reading expanded stopped status", async () => {
    await render({ ...stopped, operationState: "running", observedGameState: "running" });
    expect(mocks.list).toHaveBeenCalledWith(serverId, "owner");
    expect(container.textContent).toContain("Default New Game"); expect(container.textContent).toContain("Selected");
    expect(container.textContent).toContain("Imported Campaign"); expect(container.textContent).toContain("Stop the server to switch campaigns");
    expect(button("Use this campaign").disabled).toBe(true); expect(button("New campaign").disabled).toBe(true);
    const config = stopped.managedConfig;
    const files = { ...stopped, managedConfig: { ...config, modConfig: { ...config.modConfig, modOptions: {
        ...config.modConfig.modOptions, wandererLimit: 1_001,
    } } } };
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key-long-enough");
    const edge = createMyServersHandler({
        allowedOrigins: ["https://bannerlordcoop.com"], controlPlaneUrl: "https://control-plane.example.test", waitUntil: () => {},
        fetchImplementation: async (_url, init) => {
            const { requestId, operation, input: parameters } = JSON.parse(String(init?.body));
            expect({ operation, parameters }).toEqual({ operation: "server-files", parameters: { serverId } });
            return Response.json({ version: 1, requestId, ok: true, result: files });
        },
    });
    // Omit jsdom's AbortSignal when bridging to Node Request.
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => edge(new Request(input, { ...init, signal: undefined })));
    await render(await getMyServerFiles("synthetic-access-token-with-enough-characters", serverId));
    expect(button("Use this campaign").disabled).toBe(false); expect(button("New campaign").disabled).toBe(false);
});

it("explains why campaign controls are disabled while the server is running", async () => {
    await render({ ...stopped, operationState: "running", observedGameState: "running" });
    const tooltips = [...container.querySelectorAll('[role="tooltip"]')].map((element) => element.textContent);
    expect(tooltips).toContain("Stop the server before starting a new campaign.");
    expect(tooltips).toContain("Stop the server before switching campaigns.");
});

it("keeps New campaign disabled on a server that never started because its first Start creates the campaign", async () => {
    mocks.list.mockResolvedValue({ ok: true, campaigns: { serverId, updatedAt: stopped.updatedAt, activeSaveId: null, items: [] } });
    await render({ ...stopped, operationState: "awaiting-save", activeSave: null });
    expect(container.textContent).toContain("No campaigns are registered yet. Starting the server creates a fresh one.");
    expect(button("New campaign").disabled).toBe(true);
    const tooltips = [...container.querySelectorAll('[role="tooltip"]')].map((element) => element.textContent);
    expect(tooltips).toContain("This server has no campaign yet. Starting it creates a fresh one.");
    await act(async () => button("New campaign").click());
    expect(dialog().open).toBe(false);
    expect(mocks.change).not.toHaveBeenCalled();
});

it("selects an imported campaign with a durable request bound to the listed server revision", async () => {
    mocks.change.mockResolvedValue({ ok: true, selection: { serverId, activeSaveId: importedId, updatedAt: "2026-10-02T12:00:01.000Z" } });
    await render(stopped, true);
    await act(async () => button("Use this campaign").click());
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), action: "select-save", saveId: importedId, serverId, expectedUpdatedAt: stopped.updatedAt }, "owner");
    expect(container.textContent).toContain("Campaign selected");
    expect(mocks.refresh).toHaveBeenCalled();
});

it("starts a new campaign only after confirmation, replays the same request on retry, and reads its terminal result", async () => {
    mocks.change.mockResolvedValueOnce({ ok: false, notSubmitted: false, refresh: false, message: "Connection interrupted." });
    await render();
    expect(dialog().open).toBe(false);
    await act(async () => button("New campaign").click());
    expect(dialog().open).toBe(true);
    expect(dialog().textContent).toContain("deletes every campaign");
    expect(dialog().textContent).toContain("Your mods stay installed, and enabled mods stay on unless you turn them off in Mods. If the server can’t keep your mods, it won’t reset the campaign. Keep a copy of your mod files.");
    await act(async () => button("Delete saves and start fresh").click());
    const first = mocks.change.mock.calls[0]![0] as { requestId: string };
    expect(mocks.change).toHaveBeenCalledWith({ requestId: first.requestId, action: "reset-campaign", serverId, expectedUpdatedAt: stopped.updatedAt }, "owner");
    expect(container.textContent).toContain("Connection interrupted.");
    mocks.change.mockResolvedValueOnce({ ok: true, reset: { outcome: "enqueued", jobId: freshId, action: "reset-campaign" } });
    await act(async () => button("Delete saves and start fresh").click());
    expect((mocks.change.mock.calls[1]![0] as { requestId: string }).requestId).toBe(first.requestId);
    expect(dialog().open).toBe(false);
    expect(container.textContent).toContain("Preparing your fresh campaign");
    mocks.resetStatus.mockResolvedValue({ ok: true, status: { serverId, jobId: freshId, state: "succeeded", errorCode: null, instruction: null }, message: "Your fresh campaign is ready. Start the server when you want to play it." });
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, activeSaveId: freshId, items: [{ ...campaigns.items[0]!, saveId: freshId }] } });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("Your fresh campaign is ready");
    expect(button("New campaign").disabled).toBe(false);
});

async function beginReset() {
    mocks.change.mockResolvedValue({ ok: true, reset: { outcome: "enqueued", jobId: freshId, action: "reset-campaign" } });
    await render();
    await act(async () => button("New campaign").click());
    await act(async () => button("Delete saves and start fresh").click());
}

it("offers removal only after the runner confirms uploads and refuses the reset", async () => {
    await beginReset();
    const status = { serverId, jobId: freshId, state: "failed", errorCode: "campaign_mods_require_removal", instruction: null } as const;
    const message = campaignResetStatusMessage(status, createTranslator("en", serverTestMessages["managed-server"]).t);
    mocks.resetStatus.mockResolvedValue({ ok: true, status, message });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("export your save and keep copies of your mod files");
    expect(container.textContent).toContain("remove all uploaded mods, including disabled ones. Then retry New campaign.");
    expect(container.textContent).toContain("This deletes every campaign on the server.");
    expect(container.textContent).toContain("request a server update in a General Help ticket on our Discord.");
    expect(mocks.change).toHaveBeenCalledTimes(1);
});

it("shows the retained native reset refusal without another Reset or a changed campaign", async () => {
    await beginReset();
    mocks.resetStatus.mockResolvedValue({ ok: true, status: { serverId, jobId: freshId, state: "failed", errorCode: "agent_capability_unavailable", instruction: CAMPAIGN_RESET_RUNNER_UPDATE_INSTRUCTION }, message: runnerUpdateMessage });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("Nothing was deleted. Wait for the server update and try resetting the campaign again, or open a General Help ticket on our Discord.");
    expect(container.querySelector('a[href="https://discord.gg/5vJzfz5Zzy"]')?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(container.textContent).toContain("Default New Game");
    expect(mocks.change).toHaveBeenCalledTimes(1);
    expect(mocks.resetStatus).toHaveBeenCalledWith(serverId, freshId, "owner");
    const count = mocks.resetStatus.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(mocks.resetStatus).toHaveBeenCalledTimes(count);
    expect(button("New campaign").disabled).toBe(false);
});

it("accepts succeeded status even when the new default keeps the same save ID", async () => {
    await beginReset();
    mocks.resetStatus.mockResolvedValue({ ok: true, status: { serverId, jobId: freshId, state: "succeeded", errorCode: null, instruction: null }, message: "Your fresh campaign is ready. Start the server when you want to play it." });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toContain("Your fresh campaign is ready");
    expect(button("New campaign").disabled).toBe(false);
    expect(mocks.change).toHaveBeenCalledTimes(1);
});

it("bounds legacy status polling and does not turn a pending supported job into success from a changed selection", async () => {
    await beginReset();
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, activeSaveId: freshId } });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).not.toContain("Your fresh campaign is ready");
    mocks.resetStatus.mockResolvedValue({ ok: true, status: null, message: "The reset status is not available from the hosting service yet. Your request has not been submitted again." });
    mocks.list.mockResolvedValue({ ok: true, campaigns });
    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(container.textContent).toContain("outcome could not be confirmed");
    expect(mocks.change).toHaveBeenCalledTimes(1);
    expect(button("New campaign").disabled).toBe(false);
});

it("ignores a late reset status after the page account changes", async () => {
    await beginReset();
    let resolve!: (value: unknown) => void;
    mocks.resetStatus.mockImplementationOnce(() => new Promise(value => { resolve = value; }));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await act(async () => root.render(<TestLocalization><ManagedServerCampaigns userId="other-owner" serverId={serverId} status={stopped} /></TestLocalization>));
    await act(async () => resolve({ ok: true, status: { state: "failed" }, message: runnerUpdateMessage }));
    expect(container.textContent).not.toContain("General Help support ticket");
    expect(mocks.change).toHaveBeenCalledTimes(1);
});

it("releases the pending view after its deadline even if a status read never returns", async () => {
    await beginReset();
    mocks.resetStatus.mockImplementationOnce(() => new Promise(() => undefined));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    const count = mocks.resetStatus.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(mocks.resetStatus).toHaveBeenCalledTimes(count);
    expect(container.textContent).toContain("outcome could not be confirmed");
    expect(button("New campaign").disabled).toBe(false);
    expect(mocks.change).toHaveBeenCalledTimes(1);
});

/** Renders the campaigns tab for an owner with the given War Sails capability and campaign labels. */
async function renderModes(labels: { active?: boolean | null; imported?: boolean | null }, warSailsCapable?: boolean) {
    const label = (value: boolean | null | undefined) => value === undefined ? {} : { warSails: value };
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, items: [{ ...campaigns.items[0]!, ...label(labels.active) }, { ...campaigns.items[1]!, ...label(labels.imported) }] } });
    // A fresh root reloads the list, as opening the tab again would.
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<TestLocalization><ManagedServerCampaigns userId="owner" serverId={serverId} status={stopped} warSailsCapable={warSailsCapable} /></TestLocalization>));
    await act(async () => vi.advanceTimersByTimeAsync(0));
}
/** The reset request the component sent, without its request ID, as the exact JSON text it would forward. */
function sentReset(call = 0) {
    const { requestId, ...body } = mocks.change.mock.calls[call]![0] as Record<string, unknown>;
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    return JSON.stringify(body);
}
const classicReset = JSON.stringify({ action: "reset-campaign", serverId, expectedUpdatedAt: stopped.updatedAt });

it("explains unknown War Sails support and preserves the explicit Classic fallback on reset", async () => {
    mocks.change.mockResolvedValue({ ok: true, reset: { outcome: "enqueued", jobId: freshId, action: "reset-campaign" } });
    await render();
    expect(container.textContent).toContain("War Sails support is unknown. Restart the server to re-check support.");
    await act(async () => button("New campaign").click());
    expect(dialog().textContent).toContain("Continuing now creates a Classic campaign.");
    expect(dialog().querySelector('input[type="radio"]')).toBeNull();
    await act(async () => button("Delete saves and start fresh").click());
    expect(sentReset()).toBe(classicReset);
});

it("labels each campaign Classic or War Sails and shows nothing for an unknown label", async () => {
    await renderModes({ active: false, imported: true });
    const rows = [...container.querySelectorAll("li")];
    expect(rows[0]!.querySelector("p")!.textContent).toBe("Default New GameSelectedClassic");
    expect(rows[1]!.querySelector("p")!.textContent).toBe("Imported CampaignWar Sails");
    await renderModes({ active: null });
    expect([...container.querySelectorAll("li")].map(row => row.querySelector("p")!.textContent)).toEqual(["Default New GameSelected", "Imported Campaign"]);
});

it("notes that selecting a campaign in the other mode changes War Sails, only when both modes are known", async () => {
    await renderModes({ active: false, imported: true });
    expect(container.textContent).toContain("Using this campaign turns War Sails on. Players must enable War Sails (NavalDLC) to join.");
    await renderModes({ active: true, imported: false });
    expect(container.textContent).toContain("Using this campaign turns War Sails off. Players must disable War Sails to join.");
    for (const labels of [{ active: true, imported: true }, { active: null, imported: true }, { imported: true }]) {
        await renderModes(labels);
        expect(container.textContent).not.toContain("Using this campaign turns");
    }
});

it("offers the War Sails mode for a new campaign only when the build can run it and sends warSails only when chosen", async () => {
    mocks.change.mockResolvedValue({ ok: false, notSubmitted: true, refresh: false, message: "Not sent." });
    await renderModes({}, false);
    expect(container.textContent).not.toContain("War Sails support is unknown");
    await act(async () => button("New campaign").click());
    expect(dialog().querySelector('input[type="radio"]')).toBeNull();
    await act(async () => button("Cancel").click());

    await renderModes({}, true);
    await act(async () => button("New campaign").click());
    const radios = [...dialog().querySelectorAll<HTMLInputElement>('input[name="new-campaign-mode"]')];
    expect(radios.map(radio => [radio.value, radio.checked])).toEqual([["classic", true], ["warSails", false]]);
    expect(dialog().textContent).toContain("Campaign mode");
    await act(async () => button("Delete saves and start fresh").click());
    expect(sentReset(0)).toBe(classicReset);
    await act(async () => radios[1]!.click());
    await act(async () => button("Delete saves and start fresh").click());
    expect(sentReset(1)).toBe(JSON.stringify({ action: "reset-campaign", warSails: true, serverId, expectedUpdatedAt: stopped.updatedAt }));
    // Reopening the dialog starts from Classic again.
    await act(async () => button("Cancel").click());
    await act(async () => button("New campaign").click());
    expect(radios[0]!.checked).toBe(true);
});

it("shows load failures without hiding the controls and refuses changes before status is known", async () => {
    mocks.list.mockResolvedValue({ ok: false, message: "The campaign list could not be loaded. Try again." });
    await render(null);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
    expect(container.textContent).toContain("unavailable until the server status loads");
    expect(button("New campaign").disabled).toBe(true);
    expect(mocks.change).not.toHaveBeenCalled();
});

it("deletes only an inactive imported campaign after exact-name confirmation", async () => {
    mocks.deleteSave.mockResolvedValue({ ok: true, jobId: freshId, message: "Campaign deletion queued." });
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    await render(stopped, true);
    const deleteButton = container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement;
    expect(deleteButton).toBeTruthy();
    expect((container.querySelector('[aria-label="Delete Default New Game"]') as HTMLButtonElement | null)).toBeNull();
    await act(async () => deleteButton.click());
    expect(mocks.deleteSave).toHaveBeenCalledWith({ serverId, saveId: importedId, expectedUpdatedAt: stopped.updatedAt, confirmationText: "Imported Campaign", requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) }, "owner");
});

const deletionKey = `campaign-deletion:v1:owner:${serverId}`;
const retainedInput = { serverId, saveId: importedId, expectedUpdatedAt: stopped.updatedAt, confirmationText: "Imported Campaign", requestId: freshId };
function statusResult(state: string, message: string) {
    return { ok: true, status: { serverId, jobId: freshId, saveId: importedId, state, errorCode: state === "failed" ? "save_still_loaded" : null }, message };
}

it("reattaches after refresh and shows queued, running, retry-wait and a terminal failure without another mutation", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("queued", "Queued"))
        .mockResolvedValueOnce(statusResult("running", "Running"))
        .mockResolvedValueOnce(statusResult("retry-wait", "Waiting to retry"))
        .mockResolvedValueOnce(statusResult("failed", "This campaign is still loaded."));
    await render(stopped, true);
    expect(container.textContent).toContain("Queued");
    for (const message of ["Running", "Waiting to retry", "This campaign is still loaded."]) {
        await act(async () => vi.advanceTimersByTimeAsync(5_000));
        expect(container.textContent).toContain(message);
    }
    expect(mocks.deleteSave).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(mocks.deletionStatus).toHaveBeenCalledTimes(4);
    expect(JSON.parse(localStorage.getItem(deletionKey)!).jobId).toBe(freshId);
});

it("recovers a lost reply using the exact persisted request across a refresh", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    mocks.deleteSave.mockImplementationOnce(async (input) => {
        expect(JSON.parse(localStorage.getItem(deletionKey)!).input).toEqual(input);
        throw new Error("lost reply");
    });
    await render(stopped, true);
    await act(async () => (container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).click());
    const original = mocks.deleteSave.mock.calls[0]![0];
    await act(async () => root.unmount()); root = createRoot(container);
    await render(stopped, true);
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
    mocks.deleteSave.mockResolvedValueOnce({ ok: true, jobId: freshId, message: "Queued" });
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("succeeded", "Campaign deleted."));
    await act(async () => button("Recover deletion request").click());
    expect(mocks.deleteSave.mock.calls[1]![0]).toEqual(original);
    expect(container.textContent).toContain("Campaign deleted.");
    await act(async () => root.unmount()); root = createRoot(container);
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("succeeded", "Campaign deleted."));
    await render(stopped, true);
    expect(container.textContent).toContain("Campaign deleted.");
    expect(mocks.deleteSave).toHaveBeenCalledTimes(2);
});

it("keeps an unavailable status pending and discards late responses after switching identity", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    let finish!: (result: unknown) => void;
    mocks.deletionStatus.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await render(stopped, true);
    await act(async () => root.render(<TestLocalization><ManagedServerCampaigns userId="other" serverId={serverId} status={stopped} canDelete /></TestLocalization>));
    await act(async () => finish(statusResult("succeeded", "Private old outcome")));
    expect(container.textContent).not.toContain("Private old outcome");
    await render(stopped, true);
    expect(container.textContent).toContain("Deletion status unavailable.");
    expect(button("New campaign").disabled).toBe(false);
    expect((container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("does not block campaign controls or new deletion after a previously confirmed terminal job is pruned", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId, terminal: true }));
    await render(stopped, true);
    expect(container.textContent).toContain("Deletion status unavailable.");
    expect(button("New campaign").disabled).toBe(false);
    expect((container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).disabled).toBe(false);
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("keeps corrupted storage fail closed for deletion without blocking refresh or selection", async () => {
    localStorage.setItem(deletionKey, "{broken");
    await render(stopped, true);
    expect(button("Refresh list").disabled).toBe(false);
    expect(button("Use this campaign").disabled).toBe(false);
    expect((container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("recovers a corrupt receipt only after confirmation and a fresh list, then completes an explicitly chosen deletion", async () => {
    localStorage.setItem(deletionKey, "{broken");
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    await render(stopped, true);
    const readsBefore = mocks.list.mock.calls.length;
    expect(container.textContent).toContain("Status unknown");
    await act(async () => button("Check campaigns to recover").click());
    expect(mocks.list.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(mocks.deleteSave).not.toHaveBeenCalled();
    expect(localStorage.getItem(deletionKey)).toBeNull();
    mocks.deleteSave.mockResolvedValueOnce({ ok: true, jobId: freshId, message: "Queued" });
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("succeeded", "Campaign deleted."));
    await act(async () => (container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).click());
    expect(container.textContent).toContain("Campaign deleted.");
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
});

it("resolves an unknown receipt as deleted only when its save is absent from a fresh authorized list", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    vi.stubGlobal("confirm", vi.fn(() => true));
    await render(stopped, true);
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, items: [campaigns.items[0]] } });
    await act(async () => button("Check campaigns to recover").click());
    expect(container.textContent).toContain("Campaign deleted. It is no longer in the current campaign list.");
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("removes the retry offer when a second recovery confirms the campaign is gone", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    vi.stubGlobal("confirm", vi.fn(() => true));
    await render(stopped, true);
    await act(async () => button("Check campaigns to recover").click());
    expect(button("Try again")).toBeTruthy();
    mocks.list.mockResolvedValue({ ok: true, campaigns: { ...campaigns, items: [campaigns.items[0]] } });
    await act(async () => button("Check campaigns to recover").click());
    expect(container.textContent).toContain("Campaign deleted.");
    expect(container.textContent).not.toContain("Try again");
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("clears an earlier retry candidate when beginning a new deletion", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId, terminal: true }));
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    await render(stopped, true);
    await act(async () => button("Check campaigns to recover").click());
    expect(button("Try again")).toBeTruthy();
    mocks.deleteSave.mockResolvedValueOnce({ ok: true, jobId: defaultId, message: "Queued" });
    await act(async () => (container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).click());
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain("Try again");
    expect(JSON.parse(localStorage.getItem(deletionKey)!).jobId).toBe(defaultId);
});

it("offers a fresh UUID only for an owner-confirmed retry after checking that the unknown save still exists", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    await render(stopped, true);
    await act(async () => button("Check campaigns to recover").click());
    expect(mocks.deleteSave).not.toHaveBeenCalled();
    mocks.deleteSave.mockResolvedValueOnce({ ok: false, notSubmitted: false, message: "An operation is already active." });
    await act(async () => button("Try again").click());
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSave.mock.calls[0]![0]).toMatchObject({ ...retainedInput, requestId: expect.any(String) });
    expect(mocks.deleteSave.mock.calls[0]![0].requestId).not.toBe(retainedInput.requestId);
    expect(container.textContent).toContain("An operation is already active.");
    expect(JSON.parse(localStorage.getItem(deletionKey)!).previous).toMatchObject({ input: retainedInput, jobId: freshId });
    // An ambiguous refusal retains both identities across refresh. A later definitive
    // refusal restores the accepted job instead of losing its durable outcome.
    await act(async () => root.unmount()); root = createRoot(container);
    await render(stopped, true);
    const retryInput = mocks.deleteSave.mock.calls[0]![0];
    mocks.deleteSave.mockResolvedValueOnce({ ok: false, notSubmitted: true, message: "Safe stop required." });
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("succeeded", "Original campaign deleted."));
    await act(async () => button("Recover deletion request").click());
    expect(mocks.deleteSave.mock.calls[1]![0]).toEqual(retryInput);
    expect(JSON.parse(localStorage.getItem(deletionKey)!).jobId).toBe(freshId);
    expect(container.textContent).toContain("Original campaign deleted.");
});

it("checks campaigns on the first recovery click after an accepted deletion in this tab", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    mocks.deleteSave.mockResolvedValueOnce({ ok: true, jobId: freshId, message: "Queued" });
    await render(stopped, true);
    await act(async () => (container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).click());
    const readsBefore = mocks.list.mock.calls.length;
    await act(async () => button("Check campaigns to recover").click());
    expect(mocks.list.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(button("Try again")).toBeTruthy();
    expect(container.textContent).not.toContain("Another deletion request");
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
});

it("restores the accepted receipt when a fresh retry is definitively refused", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: freshId }));
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    await render(stopped, true);
    await act(async () => button("Check campaigns to recover").click());
    mocks.deleteSave.mockResolvedValueOnce({ ok: false, notSubmitted: true, message: "Safe stop required." });
    await act(async () => button("Try again").click());
    expect(JSON.parse(localStorage.getItem(deletionKey)!)).toMatchObject({ input: retainedInput, jobId: freshId });
    expect(mocks.deletionStatus).toHaveBeenLastCalledWith(serverId, freshId, "owner");
});

it("preserves a newer deletion receipt when an older request receives a suspended refusal", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: null }));
    const newer = { input: { ...retainedInput, requestId: defaultId }, jobId: importedId };
    mocks.deleteSave.mockImplementationOnce(async () => {
        localStorage.setItem(deletionKey, JSON.stringify(newer));
        return { ok: false, notSubmitted: true, message: "This server is suspended. The request was refused and no change was made." };
    });
    await render(stopped, true);
    await act(async () => button("Recover deletion request").click());
    expect(JSON.parse(localStorage.getItem(deletionKey)!)).toEqual(newer);
    expect(mocks.deleteSave).toHaveBeenCalledOnce();
});

it.each(["corrupt", "old target absent"])("adopts a valid receipt saved before recovery begins (%s)", async (initial) => {
    localStorage.setItem(deletionKey, initial === "corrupt" ? "{broken" : JSON.stringify({ input: { ...retainedInput, saveId: freshId }, jobId: freshId }));
    vi.stubGlobal("confirm", vi.fn(() => true));
    await render(stopped, true);
    const newer = { input: { ...retainedInput, requestId: defaultId }, jobId: importedId };
    localStorage.setItem(deletionKey, JSON.stringify(newer));
    mocks.deletionStatus.mockResolvedValueOnce({ ...statusResult("running", "Newer deletion running"), status: { ...statusResult("running", "").status, jobId: importedId } });
    await act(async () => button("Check campaigns to recover").click());
    expect(JSON.parse(localStorage.getItem(deletionKey)!)).toEqual(newer);
    expect(mocks.deletionStatus).toHaveBeenLastCalledWith(serverId, importedId, "owner");
    expect(container.textContent).toContain("Newer deletion running");
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("keeps an unknown receipt when fresh access is denied and never resubmits automatically", async () => {
    localStorage.setItem(deletionKey, "{broken");
    vi.stubGlobal("confirm", vi.fn(() => true));
    await render(stopped, true);
    mocks.list.mockResolvedValueOnce({ ok: false, message: "Access denied" });
    await act(async () => button("Check campaigns to recover").click());
    expect(localStorage.getItem(deletionKey)).toBe("{broken");
    expect(container.textContent).toContain("Status unknown");
    expect(mocks.deleteSave).not.toHaveBeenCalled();
});

it("clears a definite pre-admission refusal so another campaign request can be sent", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true)); vi.stubGlobal("prompt", vi.fn(() => "Imported Campaign"));
    mocks.deleteSave.mockResolvedValueOnce({ ok: false, notSubmitted: true, message: "Campaign no longer exists." });
    await render(stopped, true);
    await act(async () => (container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).click());
    expect(localStorage.getItem(deletionKey)).toBeNull();
    expect((container.querySelector('[aria-label="Delete Imported Campaign"]') as HTMLButtonElement).disabled).toBe(false);
});

it("adopts a newer cross-tab receipt instead of repeatedly recovering an overwritten request", async () => {
    localStorage.setItem(deletionKey, JSON.stringify({ input: retainedInput, jobId: null }));
    mocks.deleteSave.mockImplementationOnce(async () => {
        localStorage.setItem(deletionKey, JSON.stringify({ input: { ...retainedInput, requestId: defaultId }, jobId: freshId }));
        return { ok: true, jobId: importedId, message: "Queued" };
    });
    mocks.deletionStatus.mockResolvedValueOnce(statusResult("running", "Checking newer job"));
    await render(stopped, true);
    await act(async () => button("Recover deletion request").click());
    expect(container.textContent).toContain("Checking newer job");
    expect(mocks.deleteSave).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(deletionKey)!).input.requestId).toBe(defaultId);
});

