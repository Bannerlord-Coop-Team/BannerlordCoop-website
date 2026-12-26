import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { FakeSocket, openPage } from "./page.test-utils";

afterEach(() => { vi.unstubAllGlobals(); FakeSocket.opened = []; });

const backup = { backup_id: "b1", created_at: "2026-12-22T10:00:00Z", expires_at: null, saves: [] };

it("says what sleep does to players and to the address before the server falls asleep", async () => {
    const page = await openPage("settings", "RUNNING");
    await page.click("Put to sleep");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Iron Vale[^]*disconnected[^]*another port/u));
    expect(page.asked).toEqual([["hibernate", undefined]]);
    await page.unmount();
});

it("moves the server only to a Region that has a free Slot, its own unless another is chosen", async () => {
    const page = await openPage("settings", "RUNNING", { answers: { move: [{ region_code: "japan", free_slots: 3 }, { region_code: "germany", free_slots: 2 }, { region_code: "france", free_slots: 0 }] } });
    await page.click("Move…");
    const choice = (region: string) => page.container.querySelector<HTMLInputElement>(`dialog [name="region"][value="${region}"]`)!;
    expect(choice("germany").checked).toBe(true);
    await act(async () => choice("france").click());
    expect(page.button("Move server")!.disabled).toBe(true);
    await page.click("Asia");
    await page.click("Move server");
    expect(page.asked).toEqual([["move", { region_code: "japan" }]]);
    await page.unmount();
});

it("shows the server's own Region as full when no other machine is there", async () => {
    const page = await openPage("settings", "RUNNING", { answers: { move: [{ region_code: "us-east", free_slots: 1 }] } });
    await page.click("Move…");
    expect(page.container.querySelector<HTMLInputElement>('dialog [name="region"]:checked')!.value).toBe("us-east");
    await page.click("Europe");
    expect(page.container.querySelector("dialog")!.textContent).toContain("This Region is full.");
    expect(page.button("Move server")!.disabled).toBe(true);
    await page.unmount();
});

it("starts no move while no other machine has room", async () => {
    const page = await openPage("settings", "RUNNING", { answers: { move: [{ region_code: "germany", free_slots: 0 }] } });
    await page.click("Move…");
    expect(page.text()).toContain("No other machine has room for this server right now.");
    expect(page.button("Move server")!.disabled).toBe(true);
    await page.unmount();
});

it("recovers a server whose machine is silent after naming what is lost, and explains a refusal in the first two minutes", async () => {
    const page = await openPage("settings", "HOST_UNREACHABLE", { answers: { backups: [backup] }, refusal: { error_code: "PLACEMENT_CONFLICT" } });
    await page.click("Recover on another machine");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/backup of [^]*2026[^]*Everything played after that is lost/u));
    expect(page.asked).toEqual([["recover", undefined]]);
    expect(page.text()).toContain("The machine must have been silent for two minutes");
    await page.unmount();
});

it("offers no recovery without a backup, nor while the machine answers", async () => {
    const silent = await openPage("settings", "HOST_UNREACHABLE");
    expect(silent.button("Recover on another machine")).toBeUndefined();
    expect(silent.text()).toContain("This server has no backup yet");
    await silent.unmount();
    const running = await openPage("settings", "RUNNING", { answers: { backups: [backup] }, isMaintainer: true });
    expect(running.button("Recover on another machine")).toBeUndefined();
    await running.unmount();
});

it("leaves the recovery from a machine out of service to maintainers", async () => {
    const tenant = await openPage("settings", "HOST_OUT_OF_SERVICE", { answers: { backups: [backup] } });
    expect(tenant.button("Recover on another machine")).toBeUndefined();
    await tenant.unmount();
    const maintainer = await openPage("settings", "HOST_OUT_OF_SERVICE", { answers: { backups: [backup] }, isMaintainer: true });
    expect(maintainer.button("Recover on another machine")).toBeDefined();
    await maintainer.unmount();
});
