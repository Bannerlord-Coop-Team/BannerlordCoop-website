import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { openPage, type } from "./page.test-utils";

afterEach(() => vi.unstubAllGlobals());

const MOD_CONFIG = `\uFEFF{
  // how hard it is
  "Difficulty": { "PlayerReceivedDamage": "realistic", "ours": [1, 2] },
  "modOptions": { "battleSize": 400, "fastForwardEnabled": false }, // mine
}`;
const ANSWERS = { "config/server-config.json": { content: '{ "port": 27102 }', password_set: true }, "config/mod-config.json": { content: MOD_CONFIG } };

/** Opens the Config tab of a running server with both files in place. */
async function openConfig(change: Parameters<typeof openPage>[2] = {}) {
    const page = await openPage("config", "RUNNING", { answers: ANSWERS, ...change });
    const field = <T extends HTMLElement>(key: keyof typeof messages) => [...page.container.querySelectorAll("label")].find(({ textContent }) => textContent!.startsWith(messages[key]))!.querySelector<T>("input, select")!;
    return { ...page, field };
}

it("shows each setting as the game reads it, and changes only that one in its file", async () => {
    const { field, asked, replies, click, text, unmount } = await openConfig();
    expect(field<HTMLSelectElement>("setting.playerReceivedDamage").value).toBe("Realistic");
    expect(field<HTMLInputElement>("setting.fastForwardEnabled").checked).toBe(false);
    expect([field<HTMLInputElement>("setting.battleSize").value, field<HTMLInputElement>("setting.autosaveMinutes").value]).toEqual(["400", "5"]);

    await type(field("setting.battleSize"), "600");
    const content = MOD_CONFIG.replace("400", "600");
    replies["config/mod-config.json"] = { content };
    await click("Save config");
    expect(asked).toEqual([["config/mod-config.json", { content, replaces: MOD_CONFIG }]]);
    expect(text()).toContain(messages["restart.needed"]);
    await unmount();
});

it("says beside the field why the game would not take a value, and saves nothing until it is corrected", async () => {
    const { field, asked, button, text, unmount } = await openConfig();
    for (const wrong of ["", "ten", "2.5", "-1"]) {
        await type(field("setting.autosaveMinutes"), wrong);
        expect(field("setting.autosaveMinutes").getAttribute("aria-invalid")).toBe("true");
        expect(button("Save config")!.disabled).toBe(true);
    }
    expect(text()).toContain("Enter a whole number from 0 to 2,147,483,647.");
    await type(field("setting.autosaveMinutes"), "0");
    expect(button("Save config")!.disabled).toBe(false);
    expect(asked).toEqual([]);
    await unmount();
});

it("shares unsaved changes between form and JSON editor, and keeps them when someone else changed the file first", async () => {
    const { container, field, click, text, unmount } = await openConfig({ refusal: { error_code: "FILE_CHANGED" } });
    await act(async () => field("setting.traceTick").click());
    await click("JSON");
    const editor = container.querySelector("textarea")!;
    expect(JSON.parse(editor.value)).toEqual({ port: 27102, traceTick: true });
    await click("Save config");
    expect(text()).toContain(messages["error.FILE_CHANGED"]);
    expect(container.querySelector("textarea")!.value).toContain("traceTick");
    await unmount();
});
