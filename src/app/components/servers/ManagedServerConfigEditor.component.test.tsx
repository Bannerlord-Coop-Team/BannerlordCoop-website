import { createTranslator } from "@/app/lib/localization/translator";
import { TestLocalization, serverTestMessages } from "@/app/components/servers/ManagedServerLocalization.test-utils";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ManagedServerConfigEditor } from "./ManagedServerConfigEditor";
import { DEFAULT_MANAGED_SERVER_CONFIGURATION as config } from "../../../../supabase/functions/_shared/managed-server-configuration";
import type { RunnerConfigurationFile, RunnerConfigurationPart } from "../../../../supabase/functions/_shared/server-configuration-contract";

const mocks = vi.hoisted(() => ({ read: vi.fn(), readFiles: vi.fn(), limit: vi.fn(), save: vi.fn(), shown: vi.fn() }));
vi.mock("./ServerManagementWorkspace", () => ({ useServerWorkspaceSectionShown: mocks.shown }));
vi.mock("@/app/servers/managed-server-config-actions", () => ({
    readManagedServerConfig: mocks.read,
    // One action reads both files, so each load is a single request rather than two queued ones.
    readManagedServerConfigFiles: async (serverId: string, userId: string) => {
        mocks.readFiles(serverId, userId);
        const [server, mod] = await Promise.all([mocks.read(serverId, "server", userId), mocks.read(serverId, "mod", userId)]);
        return { server, mod, maximumBattleSize: mocks.limit() ?? 1000 };
    },
    saveManagedServerConfig: mocks.save,
}));

const serverId = "11111111-1111-4111-8111-111111111111";
const access = { serverId, userId: "owner", canEdit: true };
const revisions = { server: "a".repeat(64), mod: "b".repeat(64) };
const liveServer = { ...config.serverConfig, autosaveMinutes: 15 };
function file(part: RunnerConfigurationPart): RunnerConfigurationFile {
    return part === "server" ? { configPart: "server", revision: revisions.server, settings: liveServer }
        : { configPart: "mod", revision: revisions.mod, settings: config.modConfig };
}
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    mocks.read.mockImplementation(async (_serverId: string, part: RunnerConfigurationPart) => ({ ok: true, file: file(part) }));
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

async function render(props: Parameters<typeof ManagedServerConfigEditor>[0] = { configuration: config, access }) {
    await act(async () => root.render(<TestLocalization>{<ManagedServerConfigEditor {...props} />} </TestLocalization>));
    await act(async () => {});
}
function button(label: string) { const found = [...container.querySelectorAll("button")].find((el) => el.textContent === label); if (!found) throw Error(`Missing button ${label}`); return found; }
async function click(label: string) { await act(async () => button(label).click()); }
function field<T extends HTMLElement>(id: string) { const found = container.querySelector<T>(`#${id}`); if (!found) throw Error(`Missing field ${id}`); return found; }
async function type(id: string, value: string) {
    const element = field<HTMLInputElement | HTMLTextAreaElement>(id);
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => { Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
}

it("loads the live runner files, defaults to the form and saves only the changed file with its revision", async () => {
    await render();
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.read).toHaveBeenCalledWith(serverId, "server", "owner");
    expect(mocks.read).toHaveBeenCalledWith(serverId, "mod", "owner");
    expect(button("Form").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("#config-json")).toBeNull();
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("15");
    expect(container.textContent).toContain("No pending changes");
    expect(button("Save config").disabled).toBe(true);
    await type("config-serverConfig-autosaveMinutes", "20");
    expect(container.textContent).toContain("Unsaved changes to server settings");
    expect(button("Save config").disabled).toBe(false);
    const saved = { ...liveServer, autosaveMinutes: 20 };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "server", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), serverId, configPart: "server", expectedRevision: revisions.server, settings: saved }, "owner");
    expect(container.textContent).toContain("Saved server settings");
    expect(container.textContent).toContain("No pending changes");
    // The next save of the same file must use the revision returned by the previous write.
    await type("config-serverConfig-autosaveMinutes", "25");
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "server", revision: "d".repeat(64), settings: { ...saved, autosaveMinutes: 25 } } });
    await click("Save config");
    expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ expectedRevision: "c".repeat(64) }), "owner");
});

it("hides tick and publish tracing, and an owner whose file has them on can save other settings", async () => {
    const live = { ...liveServer, traceTick: true, tracePublish: true };
    mocks.read.mockImplementation(async (_serverId: string, part: RunnerConfigurationPart) => ({ ok: true,
        file: part === "server" ? { configPart: "server", revision: revisions.server, settings: live } : file(part) }));
    await render();
    expect(container.querySelector("#config-serverConfig-traceTick")).toBeNull();
    expect(container.querySelector("#config-serverConfig-tracePublish")).toBeNull();
    expect(container.querySelector("#config-serverConfig-traceBandits")).not.toBeNull();
    expect(container.textContent).toContain("No pending changes");
    await type("config-serverConfig-autosaveMinutes", "20");
    // ControlPlane turns both traces off in the file it returns, so the editor must take that value over its own draft.
    const confirmed = { ...live, autosaveMinutes: 20, traceTick: false, tracePublish: false };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "server", revision: "c".repeat(64), settings: confirmed } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "server", settings: { ...live, autosaveMinutes: 20 } }), "owner");
    expect(container.textContent).toContain("Saved server settings");
    expect(container.textContent).toContain("No pending changes");
    await click("JSON");
    expect(JSON.parse(field<HTMLTextAreaElement>("config-json").value).serverConfig).toEqual(confirmed);
});

/** Serves a live mod file whose War Sails value the active campaign set. */
function liveWarSails(warSails: boolean) {
    const modConfig = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, warSails } };
    mocks.read.mockImplementation(async (_serverId: string, part: RunnerConfigurationPart) => ({ ok: true,
        file: part === "mod" ? { configPart: "mod", revision: revisions.mod, settings: modConfig } : file(part) }));
    return modConfig;
}

/** Serves a live mod file whose saved start choices differ from the defaults as given. */
function liveStarts(overrides: Partial<typeof config.modConfig.advancedStart>) {
    const modConfig = { ...config.modConfig, advancedStart: { ...config.modConfig.advancedStart, ...overrides } };
    mocks.read.mockImplementation(async (_serverId: string, part: RunnerConfigurationPart) => ({ ok: true,
        file: part === "mod" ? { configPart: "mod", revision: revisions.mod, settings: modConfig } : file(part) }));
    return modConfig;
}

it("sends back the War Sails value it read when saving gameplay settings, even after a JSON edit tries to flip it", async () => {
    const live = liveWarSails(true);
    await render();
    await click("JSON");
    const edited = { serverConfig: liveServer, modConfig: { ...live, modOptions: { ...live.modOptions, warSails: false } } };
    await type("config-json", JSON.stringify(edited));
    // A War Sails-only edit is not a change: the active campaign owns that value.
    expect(container.textContent).toContain("No pending changes");
    await type("config-json", JSON.stringify({ ...edited, modConfig: { ...edited.modConfig, modOptions: { ...edited.modConfig.modOptions, battleSize: 600 } } }));
    const saved = { ...live, modOptions: { ...live.modOptions, battleSize: 600 } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), serverId, configPart: "mod", expectedRevision: revisions.mod, settings: saved }, "owner");
    expect((mocks.save.mock.calls[0]![0] as { settings: typeof saved }).settings.modOptions.warSails).toBe(true);
});

it("explains how to start a War Sails campaign when a JSON edit tries to turn War Sails on", async () => {
    const live = liveWarSails(false);
    await render();
    await click("JSON");
    expect(container.querySelector("#config-json-war-sails")).toBeNull();
    await type("config-json", JSON.stringify({ serverConfig: liveServer, modConfig: { ...live, modOptions: { ...live.modOptions, warSails: true } } }));
    expect(field<HTMLElement>("config-json-war-sails").textContent).toContain("New campaign");
    expect(container.textContent).toContain("No pending changes");
    await type("config-json", JSON.stringify({ serverConfig: liveServer, modConfig: live }));
    expect(container.querySelector("#config-json-war-sails")).toBeNull();
});

it("explains how to leave War Sails when a JSON edit tries to turn it off", async () => {
    const live = liveWarSails(true);
    await render();
    await click("JSON");
    await type("config-json", JSON.stringify({ serverConfig: liveServer, modConfig: { ...live, modOptions: { ...live.modOptions, warSails: false } } }));
    expect(field<HTMLElement>("config-json-war-sails").textContent).toContain("Classic campaign");
});

it("shows a form-shaped skeleton while the live configuration is loading", async () => {
    let resolveServer!: (value: unknown) => void;
    let resolveMod!: (value: unknown) => void;
    const serverPending = new Promise((resolve) => { resolveServer = resolve; });
    const modPending = new Promise((resolve) => { resolveMod = resolve; });
    mocks.read.mockImplementation((_serverId: string, part: RunnerConfigurationPart) => part === "server" ? serverPending : modPending);
    await act(async () => root.render(<TestLocalization>{<ManagedServerConfigEditor configuration={config} access={access} />} </TestLocalization>));
    expect(container.querySelector("[data-config-loading-skeleton]")).not.toBeNull();
    expect(container.querySelector("#config-serverConfig-autosaveMinutes")).toBeNull();
    expect(container.textContent).toContain("Loading the server's current configuration");
    resolveServer({ ok: true, file: file("server") }); resolveMod({ ok: true, file: file("mod") });
    await act(async () => {});
    expect(container.querySelector("[data-config-loading-skeleton]")).toBeNull();
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("15");
});

it("edits JSON, rejects invalid or unsupported settings and discards back to the loaded values", async () => {
    await render();
    await click("JSON");
    const editor = field<HTMLTextAreaElement>("config-json");
    expect(JSON.parse(editor.value)).toEqual({ serverConfig: liveServer, modConfig: config.modConfig });
    await type("config-json", "{ not json");
    expect(container.textContent).toContain("This isn't valid JSON (line 1, column 3)");
    expect(button("Save config").disabled).toBe(true);
    await type("config-json", JSON.stringify({ serverConfig: { ...liveServer, password: "secret" }, modConfig: config.modConfig }));
    expect(container.querySelector("#config-json-error")).not.toBeNull();
    expect(button("Save config").disabled).toBe(true);
    const gameplay = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, autoPauseEnabled: false } };
    await type("config-json", JSON.stringify({ serverConfig: liveServer, modConfig: gameplay }));
    expect(container.querySelector("#config-json-error")).toBeNull();
    expect(container.textContent).toContain("Unsaved changes to gameplay settings");
    await click("Form");
    expect(field<HTMLInputElement>("config-modOptions-autoPauseEnabled").checked).toBe(false);
    await click("Discard");
    expect(field<HTMLInputElement>("config-modOptions-autoPauseEnabled").checked).toBe(true);
    expect(container.textContent).toContain("No pending changes");
    expect(mocks.save).not.toHaveBeenCalled();
});

it("retries an unconfirmed save with the same request and reloads after a conflict", async () => {
    await render();
    await act(async () => field<HTMLInputElement>("config-modOptions-clientsCanUseCheats").click());
    mocks.save.mockRejectedValueOnce(new Error("Lost connection"));
    await click("Save config");
    expect(container.textContent).toContain("Connection interrupted");
    expect(container.textContent).toContain("Unsaved changes to gameplay settings");
    mocks.save.mockResolvedValueOnce({ ok: false, message: "The configuration changed or another server operation is in progress.", reload: true, notSubmitted: false });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(mocks.save.mock.calls[1][0].requestId).toBe(mocks.save.mock.calls[0][0].requestId);
    expect(mocks.save.mock.calls[1][0]).toMatchObject({ configPart: "mod", expectedRevision: revisions.mod });
    expect(container.textContent).toContain("The configuration changed");
    mocks.read.mockImplementation(async (_serverId: string, part: RunnerConfigurationPart) => ({ ok: true, file: part === "mod"
        ? { configPart: "mod", revision: "e".repeat(64), settings: config.modConfig } : file(part) }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("Reload settings");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("unsaved changes will be lost"));
    expect(mocks.read).toHaveBeenCalledTimes(4);
    expect(field<HTMLInputElement>("config-modOptions-clientsCanUseCheats").checked).toBe(false);
    expect(container.textContent).toContain("No pending changes");
    await act(async () => field<HTMLInputElement>("config-modOptions-clientsCanUseCheats").click());
    mocks.save.mockResolvedValueOnce({ ok: true, file: { configPart: "mod", revision: "f".repeat(64), settings: config.modConfig } });
    await click("Save config");
    // A conflict discards the old request identity so the retry after reload is a fresh edit.
    expect(mocks.save.mock.calls[2][0].requestId).not.toBe(mocks.save.mock.calls[0][0].requestId);
    expect(mocks.save.mock.calls[2][0].expectedRevision).toBe("e".repeat(64));
});

it("shows the stored configuration read-only without access and reports a failed live load", async () => {
    await render({ configuration: config });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(button("Form").getAttribute("aria-pressed")).toBe("true");
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("5");
    expect(container.querySelector("fieldset")!.disabled).toBe(true);
    expect(button("Save config").disabled).toBe(true);
    expect(container.textContent).toContain("Only the server owner can edit configuration");
    await act(async () => root.unmount()); root = createRoot(container);
    mocks.read.mockResolvedValue({ ok: false, message: "This server has no active runner right now, so its configuration cannot be read.", reload: false, notSubmitted: false });
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("no active runner");
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("5");
    expect(container.querySelector("fieldset")!.disabled).toBe(true);
    await type("config-serverConfig-autosaveMinutes", "9");
    expect(button("Save config").disabled).toBe(true);
    expect(mocks.save).not.toHaveBeenCalled();
    await render({});
    expect(container.textContent).toContain("Configuration is unavailable for this server.");
    expect(button("Form").disabled).toBe(true);
    expect(button("JSON").disabled).toBe(true);
});

it("loads both runner files with one request", async () => {
    await render();
    expect(mocks.readFiles).toHaveBeenCalledExactlyOnceWith(serverId, "owner");
});

it("treats invalid JSON as a discardable edit and explains where it is wrong", async () => {
    await render();
    await click("JSON");
    await type("config-json", '{\n  "serverConfig": {\n    oops\n}');
    const error = container.querySelector("#config-json-error")!;
    expect(error.textContent).toContain("This isn't valid JSON (line 3, column 5)");
    expect(field<HTMLTextAreaElement>("config-json").getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain("The JSON has unsaved edits that aren't valid yet.");
    expect(container.textContent).not.toContain("No pending changes");
    expect(button("Save config").disabled).toBe(true);
    expect(button("Discard").disabled).toBe(false);
    await click("Discard");
    expect(container.querySelector("#config-json-error")).toBeNull();
    expect(JSON.parse(field<HTMLTextAreaElement>("config-json").value)).toEqual({ serverConfig: liveServer, modConfig: config.modConfig });
    expect(container.textContent).toContain("No pending changes");
});

it("switches from invalid JSON to the form only after confirming the JSON edits are dropped", async () => {
    await render();
    await click("JSON");
    await type("config-json", JSON.stringify({ serverConfig: { ...liveServer, autosaveMinutes: 30 }, modConfig: config.modConfig }));
    await type("config-json", "{ broken");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await click("Form");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Switch to the form?"));
    expect(button("JSON").getAttribute("aria-pressed")).toBe("true");
    expect(field<HTMLTextAreaElement>("config-json").value).toBe("{ broken");
    confirm.mockReturnValueOnce(true);
    await click("Form");
    expect(button("Form").getAttribute("aria-pressed")).toBe("true");
    // The last valid JSON edit survives; only the broken text is dropped.
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("30");
    expect(container.textContent).toContain("Unsaved changes to server settings");
});

it("asks before reloading over unsaved edits and reloads without asking when clean", async () => {
    await render();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click("Reload settings");
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.readFiles).toHaveBeenCalledTimes(2);
    await type("config-serverConfig-autosaveMinutes", "42");
    await click("Reload settings");
    expect(confirm).toHaveBeenCalledOnce();
    expect(mocks.readFiles).toHaveBeenCalledTimes(2);
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("42");
    confirm.mockReturnValue(true);
    await click("Reload settings");
    expect(mocks.readFiles).toHaveBeenCalledTimes(3);
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("15");
});

it("pins the save bar to the viewport only while there are unsaved changes", async () => {
    await render();
    const bar = () => container.querySelector("[data-unsaved-bar]");
    expect(bar()).toBeNull();
    await type("config-serverConfig-autosaveMinutes", "42");
    expect(bar()?.getAttribute("data-unsaved-bar")).toBe("pinned");
    expect(bar()?.className).toContain("fixed");
    await click("Discard");
    expect(bar()).toBeNull();
});

it("keeps routine helper text out of an editable configuration", async () => {
    await render();
    expect(container.textContent).not.toContain("Editing the files on the server's runner.");
    expect(container.textContent).not.toContain("next time the server starts");
});

// Resolves real English messages without reading cookies in standalone tests.
vi.mock("@/app/lib/localization/server", () => ({
    getLocale: async () => "en",
    getMessages: async () => serverTestMessages,
    getTranslations: async (namespace: keyof typeof serverTestMessages) => createTranslator("en", serverTestMessages[namespace]),
}));

it("edits the battle size within the range the game applies and saves it to the gameplay file", async () => {
    await render();
    expect(field<HTMLInputElement>("config-modOptions-battleSize").value).toBe("1000");
    expect(container.textContent).toContain("Total troops on both sides of a battle.");
    await type("config-modOptions-battleSize", "1500");
    expect(container.textContent).toContain("Enter a value from 200 to 1,000.");
    expect(button("Save config").disabled).toBe(true);
    await type("config-modOptions-battleSize", "600");
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, battleSize: 600 } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", expectedRevision: revisions.mod, settings: saved }), "owner");
});


it("allows 1,500 only after the CP-backed read reports both enabled server mods", async () => {
    mocks.limit.mockReturnValue(12000);
    await render();
    expect(field<HTMLInputElement>("config-modOptions-battleSize").max).toBe("12000");
    expect(container.textContent).not.toContain("Limitless");
    expect(container.textContent).not.toContain("FPS");
    expect(container.textContent).not.toContain("12,000");
    expect(container.textContent).toContain("Total troops on both sides of a battle.");
    await type("config-modOptions-battleSize", "1500");
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, battleSize: 1500 } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ settings: saved }), "owner");
});

it("refreshes the invisible limit after a mod-tab visit while preserving unsaved settings", async () => {
    mocks.shown.mockReturnValue(false);
    await render();
    await type("config-serverConfig-autosaveMinutes", "25");
    mocks.limit.mockReturnValue(12000);
    mocks.shown.mockReturnValue(true);
    await render();
    expect(mocks.shown).toHaveBeenCalledWith("Save & config");
    expect(field<HTMLInputElement>("config-modOptions-battleSize").max).toBe("12000");
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("25");
    await type("config-modOptions-battleSize", "1500");
    expect(button("Save config").disabled).toBe(false);
    mocks.shown.mockReturnValue(false);
    await render();
    mocks.limit.mockReturnValue(1000);
    mocks.shown.mockReturnValue(true);
    await render();
    expect(field<HTMLInputElement>("config-modOptions-battleSize").max).toBe("1000");
    expect(field<HTMLInputElement>("config-modOptions-battleSize").value).toBe("1500");
    expect(field<HTMLInputElement>("config-serverConfig-autosaveMinutes").value).toBe("25");
    expect(button("Save config").disabled).toBe(true);
    expect(container.textContent).not.toContain("Limitless");
});

it("hides offline war protection on 0.1.5 and still saves other gameplay edits", async () => {
    await render({ configuration: config, access, installedVersion: "v0.1.5" });
    expect(container.querySelector("#config-modOptions-blockAiWarDeclarationsOnOfflinePlayers")).toBeNull();
    await type("config-modOptions-battleSize", "600");
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, battleSize: 600 } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", settings: saved }), "owner");
});

it("lets the owner block AI war declarations against offline players on 0.1.6", async () => {
    await render({ configuration: config, access, installedVersion: "0.1.6" });
    const toggle = field<HTMLInputElement>("config-modOptions-blockAiWarDeclarationsOnOfflinePlayers");
    expect(toggle.checked).toBe(false);
    expect(toggle.closest("label")!.textContent).toContain("Block AI war declarations against offline players");
    await act(async () => toggle.click());
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, blockAiWarDeclarationsOnOfflinePlayers: true } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", expectedRevision: revisions.mod, settings: saved }), "owner");
});

it.each([null, "nightly"])("offers offline war protection on builds with no recognizable version (%s)", async installedVersion => {
    await render({ configuration: config, access, installedVersion });
    expect(field<HTMLInputElement>("config-modOptions-blockAiWarDeclarationsOnOfflinePlayers").checked).toBe(false);
});

it("offers map clicks changing time on by default with its help, and saves it turned off", async () => {
    await render();
    const toggle = field<HTMLInputElement>("config-modOptions-mapClickChangesTime");
    expect(toggle.checked).toBe(true);
    expect(toggle.closest("label")!.textContent).toContain("Only applies when players are allowed to control time.");
    await act(async () => toggle.click());
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, mapClickChangesTime: false } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", settings: saved }), "owner");
    expect(field<HTMLInputElement>("config-modOptions-mapClickChangesTime").checked).toBe(false);
});

it("saves start choices for new characters and keeps them while starts are turned off", async () => {
    await render({ access, installedVersion: "v0.1.10" });
    const start = (key: string) => field<HTMLInputElement>(`config-advancedStart-${key}`);
    expect(start("maxSiblings").value).toBe("3");
    expect(field("config-advancedStart-maxSiblings-help").textContent).toBe("Choose 0–10. Set to 0 to hide this option.");
    await act(async () => start("king").click());
    await type("config-advancedStart-maxSiblings", "0");
    await act(async () => start("enabled").click());
    expect(start("king").matches(":disabled")).toBe(true);
    await act(async () => start("enabled").click());
    expect(start("king").checked).toBe(false);
    await click("JSON");
    const settings = JSON.parse(field<HTMLTextAreaElement>("config-json").value).modConfig;
    expect(settings.advancedStart).toEqual({ ...config.modConfig.advancedStart, king: false, maxSiblings: 0 });
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", expectedRevision: revisions.mod, settings }), "owner");
    expect(container.textContent).toContain("No pending changes");
});

it.each(["-1", "11"])("blocks save on sibling limit %s until starts are turned off, which restores the saved limit", async limit => {
    liveStarts({ maxSiblings: 5 });
    await render({ access, installedVersion: "0.1.10" });
    await type("config-advancedStart-maxSiblings", limit);
    expect(button("Save config").disabled).toBe(true);
    await act(async () => field<HTMLInputElement>("config-advancedStart-enabled").click());
    expect(button("Save config").disabled).toBe(false);
    expect(field<HTMLInputElement>("config-advancedStart-maxSiblings").value).toBe("5");
});

it.each([false, true])("enables naval starts only when the active campaign uses War Sails (%s)", async warSails => {
    liveWarSails(warSails);
    await render({ access, installedVersion: "0.1.11-nightly" });
    for (const key of ["fleetAdmiral", "merchantVenturer", "personalShip"]) {
        expect(field<HTMLInputElement>(`config-advancedStart-${key}`).matches(":disabled")).toBe(!warSails);
    }
});

it.each(["0.1.9", null])("blocks new JSON start overrides but allows other JSON edits on build %s", async installedVersion => {
    await render({ access, installedVersion });
    expect(container.querySelector("#config-advancedStart-enabled")).toBeNull();
    expect(container.textContent).toContain("Starting options require Coop 0.1.10");
    await click("JSON");
    const settings = JSON.parse(field<HTMLTextAreaElement>("config-json").value);
    settings.modConfig.advancedStart.king = false;
    await type("config-json", JSON.stringify(settings));
    expect(button("Save config").disabled).toBe(true);
    expect(container.textContent).toContain("Starting options require Coop 0.1.10");
    settings.modConfig.advancedStart.king = true;
    settings.modConfig.modOptions.battleSize = 600;
    await type("config-json", JSON.stringify(settings));
    expect(container.querySelector("#config-json-error")).toBeNull();
    expect(button("Save config").disabled).toBe(false);
});

it.each(["0.1.9", null])("blocks retained start overrides in gameplay writes but allows server-only edits and resets on build %s", async installedVersion => {
    const live = liveStarts({ king: false });
    await render({ access, installedVersion });
    await type("config-modOptions-battleSize", "600");
    expect(button("Save config").disabled).toBe(true);
    expect(field("config-starts-error").textContent).toBe("Starting options require Coop 0.1.10 or later.");
    await click("Discard");
    await click("JSON");
    await type("config-json", JSON.stringify({ serverConfig: liveServer, modConfig: { ...live, modOptions: { ...live.modOptions, battleSize: 600 } } }));
    expect(button("Save config").disabled).toBe(true);
    expect(container.querySelector("#config-starts-error")).not.toBeNull();
    await type("config-json", JSON.stringify({ serverConfig: { ...liveServer, autosaveMinutes: 20 }, modConfig: live }));
    expect(container.querySelector("#config-starts-error")).toBeNull();
    const saved = { ...liveServer, autosaveMinutes: 20 };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "server", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "server", settings: saved }), "owner");
    await type("config-json", JSON.stringify({ serverConfig: saved, modConfig: config.modConfig }));
    expect(button("Save config").disabled).toBe(false);
});

it("resets unsupported starting options in the form without losing other edits or saving early", async () => {
    liveStarts({ king: false, maxSiblings: 0 });
    await render({ access, installedVersion: "0.1.9" });
    await type("config-modOptions-battleSize", "600");
    await click("Reset starting options to defaults");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(container.querySelector("#config-starts-error")).toBeNull();
    const saved = { ...config.modConfig, modOptions: { ...config.modConfig.modOptions, battleSize: 600 } };
    mocks.save.mockResolvedValue({ ok: true, file: { configPart: "mod", revision: "c".repeat(64), settings: saved } });
    await click("Save config");
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ configPart: "mod", settings: saved }), "owner");
});

it("blocks a start override typed on a supported build once the installed build changes to one that cannot apply it", async () => {
    await render({ access, installedVersion: "0.1.10" });
    await click("JSON");
    const settings = JSON.parse(field<HTMLTextAreaElement>("config-json").value);
    settings.modConfig.advancedStart.king = false;
    await type("config-json", JSON.stringify(settings));
    expect(button("Save config").disabled).toBe(false);
    await render({ access, installedVersion: "0.1.9" });
    expect(button("Save config").disabled).toBe(true);
    expect(container.querySelector("#config-starts-error")).not.toBeNull();
});
