import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ControlPlaneActionCard, type AdminActionField } from "./ControlPlaneActionCard";
import type { Backup, HostingPage } from "@/app/lib/control-plane/types";
import { ControlPlaneAdminError } from "@/app/lib/control-plane/client";

const { request, session, refresh, push } = vi.hoisted(() => ({ request: vi.fn(), session: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("@/app/lib/control-plane/client", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/app/lib/control-plane/client")>(), requestControlPlaneAdmin: request,
}));
vi.mock("@/app/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ auth: { getSession: session } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));
const servers: AdminActionField = { name: "serverId", label: "Server", kind: "server", required: true, options: [
    { label: "Alpha", value: "server-a", updatedAt: "2026-09-06T12:00:00Z" },
    { label: "Bravo", value: "server-b", updatedAt: "2026-09-06T12:00:00Z" },
] };
const backup: Backup = { backupId: "backup-a", serverId: "server-a", backupType: "manual", byteSize: 1024,
    buildId: "stable-build", saveId: null, createdAt: "2026-09-06T12:00:00Z", retentionExpiresAt: "2099-09-06T12:00:00Z",
    restoreState: "available", lastErrorCode: null };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    session.mockResolvedValue({ data: { session: { access_token: "test-only" } } });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function renderRestore() {
    await act(async () => root.render(<ControlPlaneActionCard operation="restore-backup" title="Restore backup" description="Restore"
        fields={[servers, { name: "backupId", label: "Backup", kind: "backup", required: true }]} />));
}
function fieldValue(name: string) {
    return new FormData(container.querySelector("form")!).get(name);
}

function combo(name: string) {
    const input = container.querySelector(`input[type="hidden"][name="${name}"]`)?.parentElement?.querySelector('input[role="combobox"]');
    if (!(input instanceof HTMLInputElement)) throw new Error(`Missing combobox for ${name}`);
    return input;
}

function optionButtons(input: HTMLInputElement) {
    const listId = input.getAttribute("aria-controls");
    return [...document.getElementById(listId ?? "")?.querySelectorAll<HTMLButtonElement>('button[role="option"]') ?? []];
}

async function type(input: HTMLInputElement, text: string) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function key(input: HTMLInputElement, key: string) {
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}

async function select(name: string, index: number) {
    const native = container.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
    if (native) {
        await act(async () => { native.selectedIndex = index; native.dispatchEvent(new Event("change", { bubbles: true })); });
        return;
    }
    const input = combo(name);
    await act(async () => input.click());
    await act(async () => optionButtons(input)[index - 1]!.click());
}
function submit() { return container.querySelector<HTMLButtonElement>('button[type="submit"]')!; }
it("continues batch maintenance with the same request ID and resumes an interrupted page", async () => {
    const first = "00000000-0000-4000-8000-000000000001";
    const second = "00000000-0000-4000-8000-000000000002";
    request.mockResolvedValueOnce({ nextCursor: first }).mockRejectedValueOnce(new Error("Temporary failure"))
        .mockResolvedValueOnce({ nextCursor: second }).mockResolvedValueOnce({ nextCursor: null });
    await act(async () => root.render(<ControlPlaneActionCard operation="batch-maintenance" title="Batch" description="Batch maintenance"
        fields={[{ name: "releaseChannel", label: "Channel", kind: "select", valueType: "nullable", options: [] },
            { name: "reason", label: "Reason", kind: "textarea", defaultValue: "Scheduled maintenance" }]} />));
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(container.textContent).toContain("Temporary failure");
    await act(async () => container.querySelector("form")!.requestSubmit());
    const requestId = request.mock.calls[0]?.[0].requestId;
    const input = { reason: "Scheduled maintenance", releaseChannel: null };
    expect(request.mock.calls.map(([options]) => options)).toEqual([input, { ...input, cursor: first },
        { ...input, cursor: first }, { ...input, cursor: second }].map(page => ({
        accessToken: "test-only", requestId, operation: "batch-maintenance", input: page,
    })));
    expect(refresh).toHaveBeenCalledOnce();
});
it("loads backups on server selection and clears a previous server's selected backup", async () => {
    let resolveBravo!: (page: HostingPage<Backup>) => void;
    request.mockResolvedValueOnce({ items: [backup], nextCursor: null });
    request.mockImplementationOnce(() => new Promise((resolve) => { resolveBravo = resolve; }));
    await renderRestore(); expect(submit().disabled).toBe(true);
    await select("serverId", 1);
    expect(request.mock.calls[0]?.[0]).toMatchObject({ operation: "backups", input: { serverId: "server-a", limit: 100 } });
    await select("backupId", 1); expect(submit().disabled).toBe(false);
    expect(container.textContent).toContain("stable-build");
    await select("serverId", 2); expect(submit().disabled).toBe(true);
    expect(fieldValue("backupId")).not.toBe("backup-a");
    await act(async () => resolveBravo({ items: [], nextCursor: null }));
    expect(container.textContent).toContain("No restorable backups");
    expect(submit().disabled).toBe(true);
});
it("ignores a late response for a previously selected server", async () => {
    let resolveAlpha!: (page: HostingPage<Backup>) => void;
    request.mockImplementationOnce(() => new Promise((resolve) => { resolveAlpha = resolve; }));
    request.mockResolvedValueOnce({ items: [], nextCursor: null });
    await renderRestore(); await select("serverId", 1); await select("serverId", 2);
    await act(async () => resolveAlpha({ items: [backup], nextCursor: null }));
    expect(fieldValue("backupId")).not.toBe("backup-a");
    expect(submit().disabled).toBe(true);
});
it("retries failed backup reads and loads older pages without keeping a stale selection", async () => {
    request.mockRejectedValueOnce(new Error("Temporary failure"));
    request.mockResolvedValueOnce({ items: [backup], nextCursor: "older-page" });
    request.mockResolvedValueOnce({ items: [], nextCursor: null });
    await renderRestore(); await select("serverId", 1);
    expect(container.textContent).toContain("Temporary failure");
    const button = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === text)!;
    await act(async () => button("Retry").click());
    await select("backupId", 1); expect(submit().disabled).toBe(false);
    await act(async () => button("Older backups").click());
    expect(request.mock.calls[2]?.[0].input).toMatchObject({ serverId: "server-a", cursor: "older-page" });
    expect(submit().disabled).toBe(true);
});
// GHCR is the only release source of truth: Update installs the channel's current build and never names one.
it("sends Update server with a null build so the server follows its channel", async () => {
    request.mockResolvedValue({ outcome: "enqueued", job: { jobId: "job-a", serverId: "server-a", action: "update", state: "queued" } });
    await act(async () => root.render(<ControlPlaneActionCard operation="update-server" title="Update server" description="Update" fields={[servers]} />));
    await select("serverId", 1);
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toMatchObject({ operation: "update-server" });
    expect(request.mock.calls[0]?.[0].input).toEqual({ serverId: "server-a", expectedUpdatedAt: "2026-09-06T12:00:00Z", buildId: null });
});

it("resets the server and backup state with the form after an action", async () => {
    request.mockResolvedValue({ items: [backup], nextCursor: null });
    await renderRestore(); await select("serverId", 1); await select("backupId", 1);
    expect(submit().disabled).toBe(false);
    await act(async () => container.querySelector("form")!.reset());
    expect(submit().disabled).toBe(true);
    expect(fieldValue("backupId")).toBeNull();
    expect(fieldValue("serverId")).toBe("");
});

it("continues a stale job with unchanged intent and preserves selections across refreshed props", async () => {
    const updatedAt = "2026-09-06T13:00:00.000Z";
    request.mockImplementationOnce(async (options) => { throw new ControlPlaneAdminError("stale_interaction", "Stale", false, options.requestId); });
    request.mockResolvedValueOnce({ dashboard: { server: { serverId: "server-a", updatedAt } } });
    request.mockResolvedValueOnce({ outcome: "enqueued", job: { jobId: "job-a", serverId: "server-a", action: "update", state: "queued" } });
    const fields: AdminActionField[] = [servers, { name: "reason", label: "Reason", kind: "textarea" }];
    const render = (next: AdminActionField[]) => root.render(<ControlPlaneActionCard operation="update-server" title="Update" description="Update" fields={next} />);
    await act(async () => render(fields));
    await select("serverId", 1);
    container.querySelector<HTMLTextAreaElement>("textarea")!.value = "Preserve my reason";
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2][0]).toMatchObject({ requestId: request.mock.calls[0][0].requestId,
        input: { serverId: "server-a", expectedUpdatedAt: updatedAt, reason: "Preserve my reason" } });
    expect(refresh).toHaveBeenCalled();
    await act(async () => render([{ ...servers, options: servers.options!.map((option) => ({ ...option, updatedAt })) }, fields[1]]));
    expect(container.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Preserve my reason");
    expect(JSON.parse(String(fieldValue("serverId")))).toEqual({ id: "server-a", updatedAt });
});

it("refreshes non-replayable stale actions without clearing the form or resubmitting", async () => {
    request.mockImplementation(async (options) => { throw new ControlPlaneAdminError("stale_interaction", "Stale", false, options.requestId); });
    await act(async () => root.render(<ControlPlaneActionCard operation="update-settings" title="Settings" description="Settings"
        fields={[servers, { name: "reason", label: "Reason", kind: "textarea" }]} />));
    await select("serverId", 1);
    container.querySelector<HTMLTextAreaElement>("textarea")!.value = "Keep settings intent";
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledOnce();
    expect(container.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Keep settings intent");
    expect(combo("serverId").value).toBe("Alpha");
});
it("keeps the chosen server when a refresh brings a new generation of the default server", async () => {
    const at = (updatedAt: string): AdminActionField => ({ ...servers, defaultValue: JSON.stringify({ id: "server-a", updatedAt }),
        options: servers.options!.map((option) => option.value === "server-a" ? { ...option, updatedAt } : option) });
    const renderCard = (field: AdminActionField) => act(async () => root.render(<ControlPlaneActionCard operation="update-server"
        title="Update" description="Update" fields={[field]} />));
    await renderCard(at("2026-09-06T12:00:00Z"));
    await select("serverId", 2);
    await renderCard(at("2026-09-07T12:00:00Z"));
    expect(combo("serverId").value).toBe("Bravo");
    expect(JSON.parse(String(fieldValue("serverId")))).toMatchObject({ id: "server-b" });
});

it("names an optional select's empty choice and sends a provider pin only when one is chosen", async () => {
    request.mockResolvedValue({ outcome: "created" });
    await act(async () => root.render(<ControlPlaneActionCard operation="create-server" title="Create" description="Create"
        fields={[{ name: "displayName", label: "Display name", required: true, defaultValue: "Istanbul test" },
            { name: "provider", label: "Provider", kind: "select", emptyLabel: "Any provider", options: [{ label: "VPS.TC", value: "vpstc-vps" }] }]} />));
    const options = [...container.querySelector<HTMLSelectElement>('select[name="provider"]')!.options].map((option) => [option.value, option.textContent]);
    expect(options).toEqual([["", "Any provider"], ["vpstc-vps", "VPS.TC"]]);
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls[0]?.[0].input).not.toHaveProperty("provider");
    await select("provider", 1);
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls[1]?.[0].input).toMatchObject({ displayName: "Istanbul test", provider: "vpstc-vps" });
});

it("filters Lifecycle servers by name, status or ID and sends the keyboard-selected generation", async () => {
    const updatedAt = "2026-09-06T12:00:00Z";
    const action: AdminActionField = { name: "action", label: "Action", kind: "select", required: true, options: [{ label: "Start", value: "start" }] };
    await act(async () => root.render(<ControlPlaneActionCard operation="server-operation" title="Lifecycle operation" description="Lifecycle"
        fields={[{ ...servers, options: [
            { label: "Server 10 · stopped", value: "id-ten", updatedAt },
            { label: "Zebra · stopped", value: "id-zebra", updatedAt },
            { label: "server 2 · running", value: "id-two", updatedAt },
        ] }, action]} />));
    const input = combo("serverId");
    const options = () => optionButtons(input).map((button) => button.textContent);
    expect(input.labels?.[0]?.textContent).toContain("Server");
    await select("action", 1);
    await act(async () => input.focus());
    expect(options()).toEqual(["server 2 · running", "Server 10 · stopped", "Zebra · stopped"]);
    await type(input, "SeRvEr");
    expect(options()).toEqual(["server 2 · running", "Server 10 · stopped"]);
    await type(input, "RUNNING");
    expect(options()).toEqual(["server 2 · running"]);
    await type(input, "no results");
    expect(options()).toEqual([]);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("No matching options.");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).not.toHaveBeenCalled();
    await type(input, "ID-TEN");
    await key(input, "ArrowDown");
    expect(document.getElementById(input.getAttribute("aria-activedescendant")!)?.textContent).toBe("Server 10 · stopped");
    await key(input, "Enter");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(request).not.toHaveBeenCalled();
    expect(input.value).toBe("Server 10 · stopped");
    request.mockResolvedValue({});
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0].operation).toBe("server-operation");
    expect(request.mock.calls[0][0].input).toEqual({ serverId: "id-ten", expectedUpdatedAt: updatedAt, action: "start" });
});

it("keeps a plain server ID and supports selecting or pasting an account UUID", async () => {
    const listedId = "00000000-0000-4000-8000-000000000001";
    const pastedId = "00000000-0000-4000-8000-000000000002";
    request.mockResolvedValue({});
    await act(async () => root.render(<ControlPlaneActionCard operation="set-manager" title="Set manager" description="Manager"
        fields={[{ ...servers, kind: "searchable" },
            { name: "managerDiscordUserId", label: "Manager account", kind: "account", required: true,
                options: [{ label: "Manager@example.com", value: listedId }] }]} />));
    await select("serverId", 1);
    const account = combo("managerDiscordUserId");
    await type(account, "MANAGER@");
    expect(optionButtons(account).map((button) => button.textContent)).toEqual(["Manager@example.com"]);
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("must be a website account ID");
    await key(account, "ArrowDown");
    await key(account, "Enter");
    await act(async () => container.querySelector("form")!.requestSubmit());
    await type(account, pastedId);
    await key(account, "Escape");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls.map(([options]) => options.input)).toEqual([
        { serverId: "server-a", managerDiscordUserId: listedId },
        { serverId: "server-a", managerDiscordUserId: pastedId },
    ]);
});

it("keeps job generations and optional maintenance slot omission", async () => {
    request.mockResolvedValue({});
    await act(async () => root.render(<ControlPlaneActionCard operation="retry-job" title="Retry" description="Retry" fields={[
        { name: "jobId", label: "Job", kind: "job", required: true,
            options: [{ label: "Update · failed", value: "job-id", updatedAt: "2026-09-06T12:00:00Z" }] },
    ]} />));
    await select("jobId", 1);
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls[0][0].input).toEqual({ jobId: "job-id", expectedUpdatedAt: "2026-09-06T12:00:00Z" });
    await act(async () => root.render(<ControlPlaneActionCard operation="update-settings" title="Settings" description="Settings"
        fields={[{ ...servers, defaultValue: JSON.stringify({ id: "server-a" }) },
            { name: "patch.maintenanceSlot", label: "Maintenance slot", kind: "searchable",
                options: [{ label: "10:00–12:00", value: "10:00-12:00" }] }]} />));
    const slot = combo("patch.maintenanceSlot");
    await act(async () => slot.focus());
    expect(optionButtons(slot).map((button) => button.textContent)).toEqual(["None", "10:00–12:00"]);
    await key(slot, "ArrowUp");
    await key(slot, "Enter");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls[1][0].input).toEqual({ serverId: "server-a", expectedUpdatedAt: "2026-09-06T12:00:00Z",
        patch: { maintenanceSlot: "10:00-12:00" } });
    await act(async () => slot.click());
    await key(slot, "ArrowDown");
    await key(slot, "Enter");
    await act(async () => container.querySelector("form")!.requestSubmit());
    expect(request.mock.calls[2][0].input).toEqual({ serverId: "server-a", expectedUpdatedAt: "2026-09-06T12:00:00Z" });
});

it("submits the prefilled server and chosen maintenance slot after dismissing searches", async () => {
    const updatedAt = "2026-09-06T12:00:00Z";
    request.mockResolvedValue({});
    await act(async () => root.render(<ControlPlaneActionCard operation="update-settings" title="Settings" description="Settings"
        fields={[{ ...servers, defaultValue: JSON.stringify({ id: "server-a", updatedAt }) },
            { name: "patch.maintenanceSlot", label: "Maintenance slot", kind: "searchable",
                options: [{ label: "10:00–12:00", value: "10:00-12:00" }, { label: "12:00–14:00", value: "12:00-14:00" }] }]} />));

    const server = combo("serverId");
    await act(async () => server.focus());
    await type(server, "Bravo");
    expect(optionButtons(server).map((button) => button.textContent)).toEqual(["Bravo"]);
    await key(server, "Escape");
    expect(server.value).toBe("Alpha");
    expect(server.getAttribute("aria-expanded")).toBe("false");

    await select("patch.maintenanceSlot", 2);
    const slot = combo("patch.maintenanceSlot");
    await act(async () => slot.focus());
    await type(slot, "14:00");
    expect(optionButtons(slot).map((button) => button.textContent)).toEqual(["12:00–14:00"]);
    await act(async () => submit().focus());
    expect(slot.value).toBe("10:00–12:00");
    expect(slot.getAttribute("aria-expanded")).toBe("false");

    await act(async () => submit().click());
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0].input).toEqual({
        serverId: "server-a", expectedUpdatedAt: updatedAt, patch: { maintenanceSlot: "10:00-12:00" },
    });
});
