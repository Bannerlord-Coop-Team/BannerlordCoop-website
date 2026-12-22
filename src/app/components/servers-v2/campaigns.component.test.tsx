import { File } from "node:buffer";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2File } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server, type } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const save = (file_name: string, selected = false): V2File => ({ file_name, size_bytes: 1, selected, saved_at: null, campaign_day: null });

/** Opens the Campaigns tab of a server that plays Summer and also holds Winter, against an API that answers a campaign action with `refusal`, if given. */
async function openCampaigns(kind: V2DisplayStatus["kind"], refusal?: object) {
    const asked: unknown[] = [];
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
            asked.push([url.split("/").slice(-2).join("/"), JSON.parse(String(init.body))]);
            if (refusal) return Response.json(refusal, { status: 409 });
            return Response.json(url.endsWith("/export") ? { url: "https://files.example/export" } : displayStatus("LOADING"));
        }
        if (url.endsWith("/saves")) return Response.json([save("Summer.json", true), save("Summer.sav", true), save("Winter.sav")]);
        return Response.json(url.endsWith("/status") ? displayStatus(kind) : url.endsWith("/backups") ? [] : server);
    }));
    const page = await render(<ServerPage server={server} status={displayStatus(kind)} isOwner initialTab="campaigns" />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const button = (name: string) => [...page.container.querySelectorAll("button")].filter(({ textContent }) => textContent === name);
    return { ...page, asked, button };
}

it("marks the campaign the server plays, and warns before it switches to another", async () => {
    const { container, asked, button, unmount } = await openCampaigns("RUNNING");
    expect(button("Select campaign")).toHaveLength(1);
    expect([...container.querySelectorAll("li")].map(({ textContent }) => textContent!.includes("Current"))).toEqual([true, false]);
    await act(async () => button("Select campaign")[0].click());
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/“Winter”[^]*saved first, and everyone connected is disconnected/u));
    expect(asked).toEqual([["campaign/select", { save_name: "Winter" }]]);
    expect(container.textContent).toContain("“Winter” is now the server's campaign.");
    await unmount();
});

it("names the damaged campaign when the API refuses to play it", async () => {
    const { container, button, unmount } = await openCampaigns("STOPPED", { error_code: "SAVE_NOT_FOUND", save_name: "Winter" });
    await act(async () => button("Select campaign")[0].click());
    expect(container.querySelector("[role=alert]")!.textContent).toContain("The campaign “Winter” is missing or damaged. Nothing was started, stopped or changed.");
    await unmount();
});

it("starts a new campaign only under a name a campaign can have, and says when that name is taken", async () => {
    const { container, asked, button, unmount } = await openCampaigns("STOPPED", { error_code: "ALREADY_EXISTS" });
    await act(async () => button("New campaign")[0].click());
    const name = container.querySelector<HTMLInputElement>("dialog input")!;
    for (const [typed, allowed] of [["", false], ["Summer.backup1", false], ["a/b", false], [" Spring", false], ["Summer", true]] as const) {
        await type(name, typed);
        expect([typed, button("Start campaign")[0].disabled]).toEqual([typed, !allowed]);
    }
    await act(async () => container.querySelector("dialog form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(asked).toEqual([["campaign/new", { save_name: "Summer" }]]);
    expect(container.textContent).toContain(messages["error.ALREADY_EXISTS"]);
    await unmount();
});

it("downloads a campaign from the link the API signs, and says that the one being played is saved first", async () => {
    const followed: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { followed.push(this.href); });
    const { container, asked, button, unmount } = await openCampaigns("RUNNING");
    await act(async () => button("Export save")[0].click());
    expect(container.querySelector("dialog")!.textContent).toContain("This campaign is being played. It is saved anew for the download");
    await act(async () => button("Download")[0].click());
    expect([asked, followed]).toEqual([[["saves/export", { save_name: "Summer" }]], ["https://files.example/export"]]);
    expect(container.textContent).toContain("The download has started.");
    await unmount();
});

it("does not import a broken .zip, and says what it takes instead", async () => {
    const { container, button, unmount } = await openCampaigns("STOPPED");
    await act(async () => button("Import save")[0].click());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [new File(["PK no zip"], "Summer.zip")] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(container.querySelector("[role=alert]")!.textContent).toContain("This is not exactly one save.");
    expect(button("Import save").at(-1)!.disabled).toBe(true);
    await unmount();
});

it("says why a campaign could not be exported", async () => {
    const { container, button, unmount } = await openCampaigns("STOPPED", { error_code: "SAVE_NOT_FOUND", save_name: "Summer" });
    await act(async () => button("Export save")[0].click());
    await act(async () => button("Download")[0].click());
    expect(container.querySelector("[role=alert]")!.textContent).toContain("The campaign “Summer” is missing or damaged.");
    await unmount();
});
