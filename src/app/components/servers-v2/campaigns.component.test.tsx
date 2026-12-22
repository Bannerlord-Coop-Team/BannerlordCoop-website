import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2File } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server, type } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => vi.unstubAllGlobals());

const save = (file_name: string, selected = false): V2File => ({ file_name, size_bytes: 1, selected, saved_at: null, campaign_day: null });

/** Opens the Campaigns tab of a server that plays Summer and also holds Winter, against an API that answers a campaign action with `refusal`, if given. */
async function openCampaigns(kind: V2DisplayStatus["kind"], refusal?: object) {
    const asked: unknown[] = [];
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
            asked.push([url.split("/").slice(-2).join("/"), JSON.parse(String(init.body))]);
            return refusal ? Response.json(refusal, { status: 409 }) : Response.json(displayStatus("LOADING"));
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
