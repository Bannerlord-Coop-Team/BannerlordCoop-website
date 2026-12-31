import { Blob, Buffer, File } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { V2DisplayStatus, V2Mod } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

afterEach(() => vi.unstubAllGlobals());

const DESCRIPTOR = '<?xml version="1.0"?><Module><Name value="My Mod"/><Id value="My.Mod"/><DependedModules><DependedModule Id="Native"/></DependedModules></Module>';

/** A file of a chosen folder. jsdom's own files cannot be read. */
function chosen(path: string, content: string) {
    return Object.assign(new File([content], path.split("/").at(-1)!), { webkitRelativePath: path });
}

/** Opens the Mods tab against an API that keeps `mods` as a server does. */
async function openMods(mods: V2Mod[], kind: V2DisplayStatus["kind"] = "RUNNING") {
    const asked: unknown[] = [];
    const uploads: { name: string; bytes: Buffer }[] = [];
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("WebSocket", class { close() {} });
    vi.stubGlobal("Blob", Blob);
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
        const url = new URL(address, "https://site.example");
        if (url.pathname.includes("/uploads/")) {
            const name = url.searchParams.get("file_name")!;
            uploads.push({ name, bytes: Buffer.from(await (init!.body as unknown as Blob).arrayBuffer()) });
            mods = [...mods, { file_name: name, enabled: true, failed: false }];
            return new Response();
        }
        if (init?.method === "PATCH" || init?.method === "DELETE") {
            const body = JSON.parse(String(init.body));
            asked.push([init.method, body]);
            if (init.method === "DELETE") mods = mods.filter(({ file_name }) => file_name !== body.file_name);
            else if (body.load_order) mods = body.load_order.map((name: string) => mods.find(({ file_name }) => file_name === name));
            else mods = mods.map((mod) => mod.file_name === body.file_name ? { ...mod, enabled: body.enabled } : mod);
            return new Response();
        }
        if (url.pathname.endsWith("/mods")) return Response.json(mods);
        return Response.json(url.pathname.endsWith("/status") ? displayStatus(kind) : url.pathname.endsWith("/backups") ? [] : server);
    }));
    const { container, unmount } = await render(<ServerPage server={server} status={displayStatus(kind)} isOwner initialTab="mods" />);
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
    await settle();
    const button = (name: string) => [...container.querySelectorAll("button")].filter((each) => (each.getAttribute("aria-label") ?? each.textContent) === name);
    const click = async (name: string, index = 0) => { await act(async () => button(name)[index].click()); await settle(); };
    const choose = async (...files: unknown[]) => {
        const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
        Object.defineProperty(input, "files", { value: files, configurable: true });
        await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
        await settle();
    };
    const listed = () => [...container.querySelectorAll("ol > li p")].map(({ textContent }) => textContent);
    return { asked, uploads, click, choose, listed, text: () => container.textContent!, unmount };
}

it("uploads a mod's folder, under its module id, as an archive any tar reads", async () => {
    const { uploads, choose, listed, text, unmount } = await openMods([]);
    const deep = `Übung ${"long folder name/".repeat(9)}items.xml`;
    await choose(chosen("Downloaded v1.2/My Mod/submodule.xml", DESCRIPTOR), chosen(`Downloaded v1.2/My Mod/ModuleData/${deep}`, "<Items/>"),
        chosen("Downloaded v1.2/My Mod/bin/Win64_Shipping_Client/My.dll", "code"), chosen("Downloaded v1.2/readme.txt", "not part of it"));
    expect(listed()).toEqual(["My.Mod"]);
    expect(text()).toContain("“My.Mod” is on the server. Its code only runs on the players' computers; the server loads just its data.");
    expect(text()).toContain(messages["restart.needed"]);

    const folder = mkdtempSync(join(tmpdir(), "mod-"));
    writeFileSync(join(folder, "mod.tgz"), uploads[0].bytes);
    execFileSync("tar", ["-xzf", "mod.tgz"], { cwd: folder });
    const list = execFileSync("tar", ["-tzf", "mod.tgz"], { cwd: folder }).toString().trim().split(/\r?\n/u);
    expect([list.length, list[0], list[2]]).toEqual([3, "SubModule.xml", "bin/Win64_Shipping_Client/My.dll"]);
    expect(readFileSync(join(folder, "SubModule.xml"), "utf8")).toBe(DESCRIPTOR);
    expect(readFileSync(join(folder, "ModuleData", deep), "utf8")).toBe("<Items/>");
    rmSync(folder, { recursive: true });
    await unmount();
});

it("uploads nothing from a folder that is not one mod's", async () => {
    const { uploads, choose, text, unmount } = await openMods([]);
    for (const files of [[chosen("Pictures/a.png", "x")], [chosen("Modules/A/SubModule.xml", DESCRIPTOR), chosen("Modules/B/SubModule.xml", DESCRIPTOR)]]) {
        await choose(...files);
        expect(text()).toContain(messages["mods.notAMod"]);
    }
    expect(uploads).toEqual([]);
    await unmount();
});

it("names the mod that stopped the game until it is switched off, and reorders and deletes mods", async () => {
    const { asked, click, listed, text, unmount } = await openMods([{ file_name: "Good", enabled: true, failed: false }, { file_name: "Bad", enabled: true, failed: true }], "EXITED");
    const blame = messages["mods.failed"].replace("{name}", "Bad");
    expect(text()).toContain(blame);
    await click("Switch off", 1);
    expect(text()).not.toContain(blame);
    await click("Load Bad earlier");
    expect(listed()).toEqual(["Bad", "Good"]);
    await click("Delete Bad");
    expect(listed()).toEqual(["Good"]);
    expect(asked).toEqual([["PATCH", { file_name: "Bad", enabled: false }], ["PATCH", { load_order: ["Bad", "Good"] }], ["DELETE", { file_name: "Bad" }]]);
    await unmount();
});
