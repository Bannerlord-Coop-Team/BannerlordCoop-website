import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2Backup, V2File } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { FakeSocket, openPage, server } from "./page.test-utils";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); FakeSocket.opened = []; });

const save = (file_name: string, saved_at: string | null, campaign_day: number): V2File => ({ file_name, size_bytes: 1, selected: false, saved_at, campaign_day });
const backup: V2Backup = { backup_id: "b1", prefix: "rolling", uncompressed_size_bytes: 1, sha256: "", created_at: "2026-12-22T10:00:00Z", expires_at: null, skipped_entries: 0, saves: ["Summer", "Winter"] };

it("lists the autosaves newest first and loads the one the viewer chose, also when the game has saved and renamed it meanwhile", async () => {
    const page = await openPage("backups", "RUNNING", { answers: { saves: [save("March.backup2.sav", "2026-12-22T10:00:00Z", 9), save("March.backup1.sav", "2026-12-22T11:00:00Z", 12), save("Winter.backup1.sav", null, 0)] } });
    expect(page.text()).toMatch(/Campaign day 12[^]*Campaign day 9/u);
    expect(page.text()).not.toContain("Winter");
    page.replies.saves = [save("March.backup1.sav", "2026-12-22T12:00:00Z", 15), save("March.backup2.sav", "2026-12-22T11:00:00Z", 12)];

    await page.click("Load autosave");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/“March”[^]*saved first, and everyone connected is disconnected/u));
    expect(page.asked).toEqual([["campaign/select", { save_name: "March.backup2" }]]);
    expect(page.text()).toContain("The autosave is now a campaign of its own");
    await page.unmount();
});

it("does not load another autosave when the game has replaced the chosen one", async () => {
    const page = await openPage("backups", "RUNNING", { answers: { saves: [save("March.backup2.sav", "2026-12-22T10:00:00Z", 9)] } });
    page.replies.saves = [save("March.backup2.sav", "2026-12-22T11:00:00Z", 12)];
    await page.click("Load autosave");
    expect(page.asked).toEqual([]);
    expect(page.text()).toContain("This autosave is no longer there.");
    await page.unmount();
});

it("keeps saying why the autosaves could not be listed", async () => {
    const page = await openPage("backups", "RUNNING", { failing: ["saves"] });
    expect(page.container.querySelector("[aria-labelledby=autosaves-heading] [role=alert]")!.textContent).toBe(messages["error.UNAVAILABLE"]);
    await page.unmount();
});

it("downloads a backup of a sleeping server from the link the API signs, and warns of the password in it", async () => {
    const followed: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { followed.push(this.href); });
    const page = await openPage("backups", "OFFLOADED", { answers: { backups: [backup], "backups/b1/download": { url: "https://files.example/backup" } } });
    await page.click("Download");
    expect(followed).toEqual(["https://files.example/backup"]);
    expect(page.text()).toContain("also contains the game password");
    await page.unmount();
});

it("still offers the backups of a deleted server, only to its owner and only to download, and says so when it cannot list them", async () => {
    const view = { ...server, deleted_at: "2026-12-22T12:00:00Z" };
    const owner = await openPage("backups", "DELETED", { answers: { backups: [backup] }, view });
    expect([...owner.container.querySelectorAll("li button")].map(({ textContent }) => textContent)).toEqual(["Download"]);
    await owner.unmount();
    const maintainer = await openPage("backups", "DELETED", { answers: { backups: [backup] }, view, isOwner: false });
    expect(maintainer.text()).toContain("There is nothing to manage here right now.");
    await maintainer.unmount();
    const failed = await openPage("backups", "DELETED", { failing: ["backups"], view });
    expect(failed.text()).toContain(messages["error.UNAVAILABLE"]);
    expect(failed.text()).not.toContain("There is nothing to manage here");
    await failed.unmount();
});

it("restores a backup with the campaign the viewer chose among those it holds", async () => {
    const page = await openPage("backups", "RUNNING", { answers: { backups: [backup] } });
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
    const page = await openPage("backups", "RUNNING", { answers: { backups: [{ ...backup, saves: [] }] } });
    await page.click("Restore");
    expect(page.container.querySelector("dialog")!.textContent).toContain("the campaign it played when the backup was taken");
    await page.click("Restore backup");
    expect(page.asked).toEqual([["restore", { backup_id: "b1" }]]);
    await page.unmount();
});
