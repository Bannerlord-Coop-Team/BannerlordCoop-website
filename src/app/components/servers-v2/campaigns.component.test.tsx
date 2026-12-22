import { File } from "node:buffer";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2File } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { FakeSocket, openPage, type } from "./page.test-utils";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); FakeSocket.opened = []; });

const save = (file_name: string, selected = false): V2File => ({ file_name, size_bytes: 1, selected, saved_at: null, campaign_day: null });

/** What a server holds that plays Summer and also has Winter. */
const answers = { saves: [save("Summer.json", true), save("Summer.sav", true), save("Winter.sav")], "saves/export": { url: "https://files.example/export" } };

it("marks the campaign the server plays, and warns before it switches to another", async () => {
    const { container, asked, click, unmount } = await openPage("campaigns", "RUNNING", { answers });
    expect([...container.querySelectorAll("li")].map(({ textContent }) => textContent!.includes("Current"))).toEqual([true, false]);
    expect([...container.querySelectorAll("li")].map(({ textContent }) => textContent!.includes("Select campaign"))).toEqual([false, true]);
    await click("Select campaign");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/“Winter”[^]*saved first, and everyone connected is disconnected/u));
    expect(asked).toEqual([["campaign/select", { save_name: "Winter" }]]);
    expect(container.textContent).toContain("“Winter” is now the server's campaign.");
    await unmount();
});

it("names the damaged campaign when the API refuses to play it", async () => {
    const { container, click, unmount } = await openPage("campaigns", "STOPPED", { answers, refusal: { error_code: "SAVE_NOT_FOUND", save_name: "Winter" } });
    await click("Select campaign");
    expect(container.querySelector("[role=alert]")!.textContent).toContain("The campaign “Winter” is missing or damaged. Nothing was started, stopped or changed.");
    await unmount();
});

it("starts a new campaign only under a name a campaign can have, and says when that name is taken", async () => {
    const { container, asked, button, click, unmount } = await openPage("campaigns", "STOPPED", { answers, refusal: { error_code: "ALREADY_EXISTS" } });
    await click("New campaign");
    const name = container.querySelector<HTMLInputElement>("dialog input")!;
    for (const [typed, allowed] of [["", false], ["Summer.backup1", false], ["a/b", false], [" Spring", false], ["Summer", true]] as const) {
        await type(name, typed);
        expect([typed, button("Start campaign")!.disabled]).toEqual([typed, !allowed]);
    }
    await act(async () => container.querySelector("dialog form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(asked).toEqual([["campaign/new", { save_name: "Summer" }]]);
    expect(container.textContent).toContain(messages["error.ALREADY_EXISTS"]);
    await unmount();
});

it("downloads a campaign from the link the API signs, and says that the one being played is saved first", async () => {
    const followed: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { followed.push(this.href); });
    const { container, asked, click, unmount } = await openPage("campaigns", "RUNNING", { answers });
    await click("Export save");
    expect(container.querySelector("dialog")!.textContent).toContain("This campaign is being played. It is saved anew for the download");
    await click("Download");
    expect([asked, followed]).toEqual([[["saves/export", { save_name: "Summer" }]], ["https://files.example/export"]]);
    expect(container.textContent).toContain("The download has started.");
    await unmount();
});

it("does not import a broken .zip, and says what it takes instead", async () => {
    const { container, click, unmount } = await openPage("campaigns", "STOPPED", { answers });
    await click("Import save");
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["PK no zip"], "Summer.zip")] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(container.querySelector("[role=alert]")!.textContent).toContain("This is not exactly one save.");
    expect([...container.querySelectorAll("dialog button")].at(-1)!.hasAttribute("disabled")).toBe(true);
    await unmount();
});

it("lists a campaign with its autosaves as one, and deletes exactly its files", async () => {
    const march = ["March.sav", "March.json", "March.backup1.sav", "March.backup1.json"];
    const { container, asked, unmount } = await openPage("campaigns", "STOPPED", { answers: { saves: [...march, "Winter 1.5.sav"].map((name) => save(name)) } });
    expect(container.querySelectorAll("li")).toHaveLength(2);
    await act(async () => container.querySelector<HTMLButtonElement>("button[aria-label='Delete March']")!.click());
    expect(asked).toEqual(march.map((file_name) => ["saves", { file_name }]));
    await unmount();
});
