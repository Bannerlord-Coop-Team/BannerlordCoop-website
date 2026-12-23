import { afterEach, expect, it, vi } from "vitest";
import { FakeSocket, openPage, server, type } from "./page.test-utils";

afterEach(() => { vi.unstubAllGlobals(); FakeSocket.opened = []; });

it("renames the server, also while it sleeps, and refuses an empty name beside the field", async () => {
    const page = await openPage("settings", "OFFLOADED", { answers: { name: { ...server, name: "Oak Hall" } } });
    const name = page.container.querySelector<HTMLInputElement>('input[aria-label="Server name"]')!;
    await type(name, "  ");
    expect(page.text()).toContain("Enter a name.");
    expect(page.button("Save settings")!.disabled).toBe(true);

    await type(name, " Oak Hall ");
    await page.click("Save settings");
    expect(page.asked).toEqual([["name", { name: "Oak Hall" }]]);
    expect(page.container.querySelector("h1")!.textContent).toContain("Oak Hall");
    expect(name.value).toBe("Oak Hall");
    await page.unmount();
});
