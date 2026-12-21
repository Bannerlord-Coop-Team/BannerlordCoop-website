import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server, type } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

afterEach(() => vi.unstubAllGlobals());

/** Opens the Settings tab against an API that remembers the join password but only ever tells whether there is one. */
async function openSettings(kind: V2DisplayStatus["kind"], isOwner = true) {
    const api = { password: null as string | null, restarts: 0 };
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/password")) {
            api.password = JSON.parse(String(init!.body)).password;
            return new Response();
        }
        if (url.endsWith("/restart")) api.restarts += 1;
        if (url.endsWith("/config/server-config.json")) return Response.json({ content: "{}", password_set: api.password !== null });
        return Response.json(url.endsWith("/status") ? displayStatus(kind) : url.endsWith("/backups") ? [] : server);
    }));
    const page = await render(<ServerPage server={server} status={displayStatus(kind)} isOwner={isOwner} initialTab="settings" />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const button = (name: string) => [...page.container.querySelectorAll("button")].find(({ textContent }) => textContent === name);
    const field = page.container.querySelector<HTMLInputElement>("input[type=password]")!;
    /** Types a password and sends the form, as Enter does. */
    const enter = async (password: string) => {
        await type(field, password);
        await act(async () => field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    };
    return { ...page, api, button, field, enter, text: () => page.container.textContent! };
}

it("sets a password, forgets what was typed, and offers the restart it needs until that happened", async () => {
    const { api, button, field, enter, text, unmount } = await openSettings("RUNNING");
    expect(text()).toContain(messages["password.off"]);
    await enter("hunter2");
    expect([api.password, field.value]).toEqual(["hunter2", ""]);
    expect(text()).toContain(messages["password.on"]);
    expect(text()).toContain(messages["restart.needed"]);
    await act(async () => button("Restart")!.click());
    expect(api.restarts).toBe(1);
    expect(text()).not.toContain(messages["restart.needed"]);
    await unmount();
});

it("removes the password, also as a manager, and offers no restart while the server is stopped", async () => {
    const { api, button, enter, text, unmount } = await openSettings("STOPPED", false);
    await enter("hunter2");
    await act(async () => button("Remove password")!.click());
    expect(api.password).toBeNull();
    expect(text()).toContain(messages["password.off"]);
    expect([text().includes(messages["restart.needed"]), button("Restart")]).toEqual([true, undefined]);
    await unmount();
});
