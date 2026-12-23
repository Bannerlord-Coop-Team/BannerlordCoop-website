import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { FakeSocket, openPage, server, type } from "./page.test-utils";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); FakeSocket.opened = []; });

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

it("sets the maintenance window in the viewer's local time, and says when a pinned version leaves nothing to install", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Kolkata" } as Intl.ResolvedDateTimeFormatOptions);
    const page = await openPage("settings", "RUNNING", { view: { ...server, maintenance_at: "2026-12-22T21:30:00Z" }, answers: { maintenance: { ...server, maintenance_at: "2026-12-22T23:30:00Z" } } });
    const pick = page.container.querySelector<HTMLSelectElement>('select[aria-label="Maintenance window"]')!;
    const choose = (field: HTMLSelectElement, value: string) => act(async () => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(pick.selectedOptions[0].textContent).toBe("3:00 AM");

    await choose(pick, "05:00");
    await page.click("Save settings");
    expect(page.button("Save settings")).toBeUndefined();
    await choose(pick, "");
    await page.click("Save settings");
    expect(page.asked).toEqual([["maintenance", { hour: 5, time_zone: "Asia/Kolkata" }], ["maintenance", { hour: null }]]);
    expect(page.text()).not.toContain("nothing to install");
    await page.unmount();

    const pinned = await openPage("settings", "RUNNING", { view: { ...server, release_channel: "sha256:fd0ca762" } });
    expect(pinned.text()).toContain("pinned to one version, so there is nothing to install");
    await pinned.unmount();
});
