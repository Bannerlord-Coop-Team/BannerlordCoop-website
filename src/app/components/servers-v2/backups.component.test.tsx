import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2Backup, V2DisplayStatus, V2File } from "@/app/lib/control-plane-v2/contract";
import { displayStatus, FakeSocket, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); FakeSocket.opened = []; });

const save = (file_name: string, saved_at: string, campaign_day: number): V2File => ({ file_name, size_bytes: 1, selected: false, saved_at, campaign_day });
const backup: V2Backup = { backup_id: "b1", prefix: "rolling", uncompressed_size_bytes: 1, sha256: "", created_at: "2026-12-22T10:00:00Z", expires_at: null, skipped_entries: 0, saves: ["Summer", "Winter"] };

/** Opens the Backups tab against an API that answers by path; returns what was asked of it besides reading. */
async function openBackups(answers: Record<string, unknown>, kind: V2DisplayStatus["kind"] = "RUNNING", { isOwner = true, view = server } = {}) {
    const asked: unknown[] = [];
    const replies: Record<string, unknown> = { "": view, status: displayStatus(kind), backups: [], saves: [], ...answers };
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        const path = url.split("/").slice(5).join("/");
        if (init?.method !== "GET") asked.push([path, init?.body && JSON.parse(String(init.body))]);
        return Response.json(replies[path] ?? {});
    }));
    const page = await render(<ServerPage server={view} status={displayStatus(kind)} isOwner={isOwner} initialTab="backups" />);
    await act(async () => FakeSocket.opened[0].say({ type: "status", console_attached: true, server: displayStatus(kind) }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const text = () => page.container.textContent!;
    const click = (name: string, at = 0) => act(async () => [...page.container.querySelectorAll("button")].filter(({ textContent }) => textContent === name)[at].click());
    return { ...page, asked, replies, text, click };
}

it("loads the autosave the viewer chose, also when the game has saved and renamed it meanwhile", async () => {
    const page = await openBackups({ saves: [save("March.backup1.sav", "2026-12-22T11:00:00Z", 12), save("March.backup2.sav", "2026-12-22T10:00:00Z", 9)] });
    expect(page.text()).toMatch(/Campaign day 12[^]*Campaign day 9/u);
    page.replies.saves = [save("March.backup1.sav", "2026-12-22T12:00:00Z", 15), save("March.backup2.sav", "2026-12-22T11:00:00Z", 12)];

    await page.click("Load autosave");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/“March”[^]*saved first, and everyone connected is disconnected/u));
    expect(page.asked).toEqual([["campaign/select", { save_name: "March.backup2" }]]);
    expect(page.text()).toContain("The autosave is now a campaign of its own");
    await page.unmount();
});

it("does not load another autosave when the game has replaced the chosen one", async () => {
    const page = await openBackups({ saves: [save("March.backup2.sav", "2026-12-22T10:00:00Z", 9)] });
    page.replies.saves = [save("March.backup2.sav", "2026-12-22T11:00:00Z", 12)];
    await page.click("Load autosave");
    expect(page.asked).toEqual([]);
    expect(page.text()).toContain("The game has replaced this autosave with a newer one in the meantime.");
    await page.unmount();
});

it("says that a sleeping server must wake before its autosaves are seen", async () => {
    const page = await openBackups({}, "OFFLOADED");
    expect(page.text()).toContain("Wake the server to see and change its saves and config.");
    expect(page.text()).not.toContain("The game has not kept any autosaves yet.");
    await page.unmount();
});

it("downloads a backup of a sleeping server from the link the API signs, and warns of the password in it", async () => {
    const followed: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { followed.push(this.href); });
    const page = await openBackups({ backups: [backup], "backups/b1/download": { url: "https://files.example/backup" } }, "OFFLOADED");
    await page.click("Download");
    expect(followed).toEqual(["https://files.example/backup"]);
    expect(page.text()).toContain("also contains the game password");
    await page.unmount();
});

it("still offers the backups of a deleted server, only to its owner and only to download", async () => {
    const view = { ...server, deleted_at: "2026-12-22T12:00:00Z" };
    const owner = await openBackups({ backups: [backup] }, "DELETED", { view });
    expect([...owner.container.querySelectorAll("li button")].map(({ textContent }) => textContent)).toEqual(["Download"]);
    await owner.unmount();
    const maintainer = await openBackups({ backups: [] }, "DELETED", { view, isOwner: false });
    expect(maintainer.text()).toContain("There is nothing to manage here right now.");
    await maintainer.unmount();
});

it("restores a backup with the campaign the viewer chose among those it holds", async () => {
    const page = await openBackups({ backups: [backup] });
    await page.click("Restore");
    const choice = page.container.querySelector<HTMLSelectElement>("dialog select")!;
    expect([...choice.options].map(({ value }) => value)).toEqual(["Summer", "Winter"]);
    choice.value = "Winter";
    await act(async () => choice.dispatchEvent(new Event("change", { bubbles: true })));
    await page.click("Restore backup");
    expect(page.asked).toEqual([["restore", { backup_id: "b1", save_name: "Winter" }]]);
    await page.unmount();
});

it("restores an older backup, which names no campaigns, with the one played then", async () => {
    const page = await openBackups({ backups: [{ ...backup, saves: [] }] });
    await page.click("Restore");
    expect(page.container.querySelector("dialog")!.textContent).toContain("the campaign it played when the backup was taken");
    await page.click("Restore backup");
    expect(page.asked).toEqual([["restore", { backup_id: "b1" }]]);
    await page.unmount();
});
