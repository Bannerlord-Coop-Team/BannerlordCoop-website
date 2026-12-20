import { Blob, Buffer, File } from "node:buffer";
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { V2_MAX_PIECE_BYTES, type V2DisplayStatus, type V2ErrorCode, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { CampaignsCard } from "./CampaignsCard";
import type { ServerView } from "./use-server";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const server = { server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10" } as V2ServerView;
const status = { kind: "STOPPED", active_operation: null } as V2DisplayStatus;

/** Two and a half pieces that all differ. */
const bytes = Uint8Array.from({ length: V2_MAX_PIECE_BYTES * 2.5 }, (_, index) => index / 65_521);

/** Imports a save; `answer` refuses a piece by its offset and attempt, or lets it arrive. `uploads` holds what arrived, by upload and file. */
async function importSave(answer: (offset: number, attempt: number) => V2ErrorCode | null, { file = new File([bytes], "Big World.sav"), saved = [] as string[], onChosen = () => {} }: { file?: File; saved?: string[]; onChosen?: () => void } = {}) {
    const sent: number[] = [];
    const uploads: Record<string, Buffer> = {};
    const bars: number[] = [];
    const report = vi.fn();
    const container = document.createElement("div");
    const bar = () => container.querySelector("progress");
    // jsdom's own files cannot be read.
    vi.stubGlobal("Blob", Blob);
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: { body: Blob }) => {
        if (!address.includes("/uploads/")) return Response.json(saved.map((file_name) => ({ file_name, size_bytes: 1 })));
        const url = new URL(address, "https://site.example");
        const offset = Number(url.searchParams.get("offset"));
        bars.push(bar()!.value);
        sent.push(offset);
        const refusal = answer(offset, sent.filter((earlier) => earlier === offset).length);
        if (refusal) return Response.json({ error_code: refusal }, { status: 409 });
        const piece = Buffer.from(await init!.body.arrayBuffer());
        if (createHash("sha256").update(piece).digest("hex") !== url.searchParams.get("sha256")) return Response.json({ error_code: "UPLOAD_BROKEN" }, { status: 409 });
        const upload = `${url.pathname.split("/").at(-1)} ${url.searchParams.get("area")}/${url.searchParams.get("file_name")} ${url.searchParams.get("size")}`;
        uploads[upload] = Buffer.concat([uploads[upload] ?? Buffer.of(), piece]);
        return new Response();
    }));
    vi.stubGlobal("confirm", vi.fn(() => false));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const view = { state: { server, status, pending: null, notice: null }, report, clearNotice: vi.fn() } as unknown as ServerView;
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages }}><CampaignsCard view={view} blocked={null} /></LocalizationProvider>));
    const button = (name: string) => [...container.querySelectorAll("button")].filter((each) => each.textContent === name).at(-1)!;
    await act(async () => button("Import save").click());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    onChosen();
    await act(async () => button("Import save").click());
    // Reading and hashing a piece takes real time, waiting before a retry does not.
    while (button("Import save").disabled) await act(async () => { await vi.advanceTimersByTimeAsync(20_000); await new Promise((resolve) => setImmediate(resolve)); });
    await act(async () => root.unmount());
    return { sent, bars, uploads, said: report.mock.calls.at(-1)?.[1].text as string | undefined };
}

it("sends only the piece again that was lost halfway, and moves the bar only for pieces that arrived", async () => {
    const [second, third] = [V2_MAX_PIECE_BYTES, V2_MAX_PIECE_BYTES * 2];
    const { sent, bars, uploads, said } = await importSave((offset, attempt) => offset === second && attempt < 3 ? "UPLOAD_BROKEN" : null);
    expect(sent).toEqual([0, second, second, second, third]);
    expect(bars).toEqual([0, second, second, second, third]);
    expect(said).toBe("Upload finished.");
    expect(Object.keys(uploads)).toEqual([expect.stringMatching(new RegExp(`^[0-9a-f-]{36} saves/Big World.sav ${bytes.length}$`, "u"))]);
    expect(Object.values(uploads)[0].equals(bytes)).toBe(true);
});

it("goes on after another operation on the server, however long that takes", async () => {
    const { sent, said } = await importSave((offset, attempt) => offset === 0 && attempt < 30 ? "BUSY" : null);
    expect([sent.length, said]).toEqual([32, "Upload finished."]);
});

it("asks before it replaces a save, also one that appeared after the page listed them", async () => {
    const saved: string[] = [];
    const { sent } = await importSave(() => null, { saved, onChosen: () => saved.push("Big World.sav") });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("will be replaced: Big World.sav."));
    expect(sent).toEqual([]);
});

it("stops at once and names the file when the server has no room for it", async () => {
    const { sent, said } = await importSave(() => "QUOTA_EXCEEDED");
    expect(sent).toEqual([0]);
    expect(said).toBe(`Big World.sav: ${messages["error.QUOTA_EXCEEDED"]}`);
});

it("ends the import when the file changes on disk while it is read", async () => {
    const file = new File(["x"], "Big World.sav");
    file.slice = () => Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) });
    const { sent, said } = await importSave(() => null, { file });
    expect([sent, said]).toEqual([[], "Big World.sav: Part of the file was lost on the way. Upload it again."]);
});
