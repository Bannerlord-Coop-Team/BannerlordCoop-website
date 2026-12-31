import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server, type } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

afterEach(() => vi.unstubAllGlobals());

/** Opens the Settings tab against a website that knows one account, friend@x.test. */
async function openSettings(isOwner: boolean) {
    const site = { managers: [] as string[], asked: 0 };
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (!url.endsWith("/managers")) return Response.json(url.endsWith("/status") ? displayStatus("STOPPED") : url.endsWith("/backups") ? [] : url.includes("/config/") ? { content: "{}", password_set: false } : server);
        site.asked += 1;
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        if (init?.method === "DELETE") site.managers = site.managers.filter((email) => email !== body.manager_user_id);
        if (init?.method === "POST" && body.email !== "friend@x.test") return Response.json({ error_code: "ACCOUNT_NOT_FOUND" }, { status: 404 });
        if (init?.method === "POST") site.managers.push(body.email);
        return Response.json(site.managers.map((email) => ({ manager_user_id: email, email })));
    }));
    const page = await render(<ServerPage server={server} status={displayStatus("STOPPED")} isOwner={isOwner} initialTab="settings" />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const field = page.container.querySelector<HTMLInputElement>("#manager-email");
    /** Types an email and sends the form. */
    const add = async (email: string) => {
        await type(field!, email);
        await act(async () => field!.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    };
    return { ...page, site, field, add, text: () => page.container.textContent! };
}

it("adds a manager by email, keeps an email nobody has for correction, and removes the manager again", async () => {
    const { container, site, field, add, text, unmount } = await openSettings(true);
    expect(text()).toContain(messages["managers.none"]);
    await add("frend@x.test");
    expect([text().includes(messages["error.ACCOUNT_NOT_FOUND"]), field!.value]).toEqual([true, "frend@x.test"]);
    await add("friend@x.test");
    expect([site.managers, field!.value]).toEqual([["friend@x.test"], ""]);
    await act(async () => container.querySelector<HTMLButtonElement>("button[aria-label='Remove friend@x.test']")!.click());
    expect([site.managers, text().includes(messages["managers.none"])]).toEqual([[], true]);
    await unmount();
});

it("shows managers no way to change who manages the server", async () => {
    const { site, field, text, unmount } = await openSettings(false);
    expect([field, site.asked, text().includes(messages["managers.title"])]).toEqual([null, 0, false]);
    await unmount();
});
