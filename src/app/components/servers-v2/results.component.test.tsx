import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2LastOperation, V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { BackupsPanel } from "./BackupsPanel";
import { FakeSocket } from "./FakeSocket.test-utils";
import { useServer } from "./use-server";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.unstubAllGlobals(); FakeSocket.opened = []; });

const server = { server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", name: "Iron Vale", crash_notices: [] } as unknown as V2ServerView;
const status = (kind: V2DisplayStatus["kind"], change: Partial<V2DisplayStatus>) => ({ type: "status", console_attached: true, server: { kind, active_operation: null, current_step: null, progress_percent: null, exit_code: null, players: null, speed: null, last_operation: null, ...change } });
const restored = (failure: V2LastOperation["failure"], finishedAt = new Date()): V2LastOperation => ({ kind: "restore", finished_at: finishedAt.toISOString(), failure });

/** Opens the Backups tab of a page whose live connection then says `told`, and returns what the tab shows. */
async function openBackups(...told: object[]) {
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/backups") ? [] : server)));
    function Page() { return <BackupsPanel view={useServer({ server, status: null })} />; }
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages }}><Page /></LocalizationProvider>));
    const shown: string[] = [];
    for (const message of told) {
        await act(async () => FakeSocket.opened[0].say(message));
        shown.push(container.textContent ?? "");
    }
    await act(async () => root.unmount());
    return shown;
}

it("says that a restore failed, why, and that the old world is back, for whoever watches", async () => {
    const [running, ended] = await openBackups(
        status("BUSY", { active_operation: "restore", current_step: "loading_world" }),
        status("RUNNING", { last_operation: restored("GAME_DID_NOT_START") }));
    expect(running).toContain("loading the world, which can take a few minutes");
    expect(running).not.toContain("%");
    expect(ended).toContain("Restore: failed. The game did not finish starting. The world, config and mods you had before are put back.");
});

it("still says it after a reload, until it is a day old", async () => {
    expect((await openBackups(status("STOPPED", { last_operation: restored(null) })))[0]).toContain("Restore: worked.");
    FakeSocket.opened = [];
    const yesterday = new Date(Date.now() - 25 * 60 * 60_000);
    expect((await openBackups(status("STOPPED", { last_operation: restored("INTERNAL", yesterday) })))[0]).not.toContain("Restore: failed.");
});
