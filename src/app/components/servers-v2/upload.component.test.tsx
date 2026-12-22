import { Blob, Buffer, File } from "node:buffer";
import { createHash } from "node:crypto";
import { act } from "react";
import { zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { V2_MAX_PIECE_BYTES, type V2DisplayStatus, type V2ErrorCode } from "@/app/lib/control-plane-v2/contract";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { displayStatus, FakeSocket, render, server } from "./page.test-utils";
import { ServerPage } from "./ServerPage";

// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); FakeSocket.opened = []; });

/** Two and a half pieces that all differ. */
const bytes = Uint8Array.from({ length: V2_MAX_PIECE_BYTES * 2.5 }, (_, index) => index / 65_521);

type Answer = (offset: number, attempt: number, fileName: string) => V2ErrorCode | null;

/** An API that holds the saves in `saved`; `answer` refuses a piece by its offset, attempt and file, or lets it arrive. `uploads` holds what arrived, by upload and file. */
function fakeApi(answer: Answer, saved: string[]) {
    const sent: number[] = [];
    const uploads: Record<string, Buffer> = {};
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: { body: Blob }) => {
        const url = new URL(address, "https://site.example");
        if (url.pathname.endsWith("/status")) return Response.json(displayStatus("RUNNING"));
        if (url.pathname.endsWith("/saves")) return Response.json(saved.map((file_name) => ({ file_name, size_bytes: 1 })));
        if (!url.pathname.includes("/uploads/")) return Response.json(url.pathname.endsWith("/backups") ? [] : server);
        const offset = Number(url.searchParams.get("offset"));
        sent.push(offset);
        const refusal = answer(offset, sent.filter((earlier) => earlier === offset).length, url.searchParams.get("file_name")!);
        if (refusal) return Response.json({ error_code: refusal }, { status: 409 });
        const piece = Buffer.from(await init!.body.arrayBuffer());
        if (createHash("sha256").update(piece).digest("hex") !== url.searchParams.get("sha256")) return Response.json({ error_code: "UPLOAD_BROKEN" }, { status: 409 });
        const upload = `${url.pathname.split("/").at(-1)} ${url.searchParams.get("area")}/${url.searchParams.get("file_name")} ${url.searchParams.get("size")}`;
        uploads[upload] = Buffer.concat([uploads[upload] ?? Buffer.of(), piece]);
        return new Response();
    }));
    return { sent, uploads };
}

type Import = {
    status?: V2DisplayStatus;
    files?: File[];
    saved?: string[];
    /** Whether the viewer agrees to replace saves. */
    agrees?: boolean;
    /** What happens while the dialog is open. */
    onChosen?: () => void;
    /** What the live connection says long after the import. */
    later?: V2DisplayStatus;
    /** Whether the viewer leaves the page while the first piece is under way. */
    leaves?: boolean;
    /** What the viewer does after the import. */
    afterwards?: (click: (name: string) => Promise<void>) => Promise<void>;
};

/** Imports a save on the Campaigns tab of a server page and returns what the page says in the end. */
async function importSave(answer: Answer, { status = displayStatus("STOPPED"), files = [new File([bytes], "Big World.sav")], saved = [], agrees = false, onChosen = () => {}, later = status, leaves = false, afterwards }: Import = {}) {
    const bars = new Set<number>();
    const { sent, uploads } = fakeApi(answer, saved);
    // jsdom's own files cannot be read.
    vi.stubGlobal("Blob", Blob);
    vi.stubGlobal("File", File);
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("confirm", vi.fn(() => agrees));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { container, unmount } = await render(<ServerPage server={server} status={status} isOwner initialTab="campaigns" />);
    const say = (told: V2DisplayStatus) => act(async () => FakeSocket.opened.at(-1)!.say({ type: "status", console_attached: false, server: told }));
    await say(status);

    const button = (name = "Import save") => [...container.querySelectorAll("button")].filter((each) => each.textContent === name).at(-1)!;
    const click = (name: string) => act(async () => button(name).click());
    await click("Import save");
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: files });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    if (files[0].name.endsWith(".zip")) await act(async () => new Promise((resolve) => setImmediate(resolve)));
    onChosen();
    await click("Import save");
    /** Lets 20 seconds pass, after which the API repeats the status; reading and hashing a piece takes real time meanwhile. */
    const pass = async (told: V2DisplayStatus) => {
        await act(async () => { await vi.advanceTimersByTimeAsync(20_000); await new Promise((resolve) => setImmediate(resolve)); });
        await say(told);
        const bar = container.querySelector("progress");
        if (bar) bars.add(bar.value);
    };
    while (leaves && sent.length === 0) await pass(status);
    if (leaves) await unmount();
    while (button()?.disabled) await pass(status);
    await pass(later);
    await afterwards?.(click);
    const said = container.textContent!;
    await unmount();
    return { sent, bars, uploads, said };
}

it("sends only the piece again that was lost halfway", async () => {
    const [second, third] = [V2_MAX_PIECE_BYTES, V2_MAX_PIECE_BYTES * 2];
    const { sent, uploads, said } = await importSave((offset, attempt) => offset === second && attempt < 3 ? "UPLOAD_BROKEN" : null);
    expect(sent).toEqual([0, second, second, second, third]);
    expect(said).toContain("Upload finished.");
    expect(Object.keys(uploads)).toEqual([expect.stringMatching(new RegExp(`^[0-9a-f-]{36} saves/Big World.sav ${bytes.length}$`, "u"))]);
    expect(Object.values(uploads)[0].equals(bytes)).toBe(true);
});

it("waits for another operation on the server, however long that takes, with the bar at what has arrived", async () => {
    const { sent, bars, said } = await importSave((offset, attempt) => offset === V2_MAX_PIECE_BYTES && attempt < 30 ? "BUSY" : null);
    expect([sent.length, said.includes("Upload finished.")]).toEqual([32, true]);
    expect(bars).toContain(V2_MAX_PIECE_BYTES);
    expect(Math.max(...bars)).toBeLessThanOrEqual(V2_MAX_PIECE_BYTES * 2);
});

it("gives up and names the file when the API stays away", async () => {
    const { sent, said } = await importSave(() => "UNAVAILABLE");
    expect(sent).toEqual(Array(11).fill(0));
    expect(said).toContain(`Big World.sav: ${messages["error.UNAVAILABLE"]}`);
});

it("asks before it replaces a save, also one that appeared after the page listed them", async () => {
    const saved: string[] = [];
    const refused = await importSave(() => null, { saved, onChosen: () => saved.push("Big World.sav") });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("will be replaced: Big World.sav."));
    expect(refused.sent).toEqual([]);

    const agreed = await importSave(() => null, { saved, agrees: true });
    expect([agreed.sent.length, agreed.said.includes("Upload finished.")]).toEqual([3, true]);
});

it("lets a running server take a new save but replaces none, because it writes its own world over it when it stops", async () => {
    expect((await importSave(() => null, { status: displayStatus("RUNNING"), saved: ["Other.sav"] })).sent.length).toBe(3);
    const { sent, said } = await importSave(() => null, { status: displayStatus("RUNNING"), saved: ["Big World.sav"] });
    expect(sent).toEqual([]);
    expect(said).toContain("Stop the server before you delete or replace a campaign.");
});

it("uploads both files of a campaign, and still names the one that found no room when its owner comes back later", async () => {
    const files = [new File([bytes], "Big World.sav"), new File(["{}"], "Big World.json")];
    const { uploads, said } = await importSave((_offset, _attempt, fileName) => fileName === "Big World.json" ? "QUOTA_EXCEEDED" : null, { files, later: displayStatus("RUNNING") });
    expect(Object.keys(uploads)).toEqual([expect.stringContaining("Big World.sav")]);
    expect(said).toContain(`Big World.json: ${messages["error.QUOTA_EXCEEDED"]}`);
});

it("imports an exported .zip as the two files in it", async () => {
    const zip = zipSync({ "Big World.sav": bytes, "Big World.json": Buffer.from("{}") }, { level: 0 });
    const { uploads, said } = await importSave(() => null, { files: [new File([zip], "Big World.zip")] });
    expect(Object.keys(uploads).map((upload) => upload.slice(37))).toEqual([`saves/Big World.sav ${bytes.length}`, "saves/Big World.json 2"]);
    expect(Object.values(uploads)[0].equals(bytes)).toBe(true);
    expect(said).toContain("Upload finished.");
});

it("ends the import when the file changes on disk while it is read", async () => {
    const file = new File(["x"], "Big World.sav");
    file.slice = () => Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) });
    const { sent, said } = await importSave(() => null, { files: [file] });
    expect(sent).toEqual([]);
    expect(said).toContain("Big World.sav: Part of the file was lost on the way. Upload it again.");
});

it("still names the file that failed after the server was started from another tab of the page", async () => {
    const { said } = await importSave(() => "QUOTA_EXCEEDED", { afterwards: async (click) => { await click("Console"); await click("Start"); } });
    expect(said).toContain(messages["power.startDone"]);
    expect(said).toContain(`Big World.sav: ${messages["error.QUOTA_EXCEEDED"]}`);
});

it("sends no more once the viewer left the page, so no forgotten upload replaces a newer one", async () => {
    const { sent } = await importSave(() => "BUSY", { leaves: true });
    expect(sent).toEqual([0]);
});
