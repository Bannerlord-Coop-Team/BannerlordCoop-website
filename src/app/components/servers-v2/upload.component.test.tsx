import { Blob, File } from "node:buffer";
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

/** Imports a save of two and a half pieces; `answer` refuses a piece by its offset and attempt, or lets it arrive. */
async function importSave(answer: (offset: number, attempt: number) => V2ErrorCode | null, file = new File([new Uint8Array(V2_MAX_PIECE_BYTES * 2.5)], "Big World.sav")) {
    const sent: number[] = [];
    const bars: number[] = [];
    const report = vi.fn();
    const container = document.createElement("div");
    const bar = () => container.querySelector("progress");
    // jsdom's own files cannot be read.
    vi.stubGlobal("Blob", Blob);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        if (!url.includes("/uploads/")) return Response.json([]);
        const offset = Number(new URL(url, "https://site.example").searchParams.get("offset"));
        bars.push(bar()!.value);
        sent.push(offset);
        const refusal = answer(offset, sent.filter((earlier) => earlier === offset).length);
        return refusal ? Response.json({ error_code: refusal }, { status: 409 }) : new Response();
    }));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const view = { state: { server, status, pending: null, notice: null }, report, clearNotice: vi.fn() } as unknown as ServerView;
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages }}><CampaignsCard view={view} blocked={null} /></LocalizationProvider>));
    const button = (name: string) => [...container.querySelectorAll("button")].filter((each) => each.textContent === name).at(-1)!;
    await act(async () => button("Import save").click());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await act(async () => button("Import save").click());
    await vi.waitFor(async () => {
        await act(async () => vi.advanceTimersByTimeAsync(20_000));
        expect(report).toHaveBeenCalled();
    }, 10_000);
    const stillUploading = bar() !== null;
    await act(async () => root.unmount());
    return { sent, bars, stillUploading, said: report.mock.calls.at(-1)![1].text as string };
}

it("sends only the piece again that was lost halfway, and moves the bar only for pieces that arrived", async () => {
    const [second, third] = [V2_MAX_PIECE_BYTES, V2_MAX_PIECE_BYTES * 2];
    const { sent, bars, stillUploading, said } = await importSave((offset, attempt) => offset === second && attempt < 3 ? "UPLOAD_BROKEN" : null);
    expect(sent).toEqual([0, second, second, second, third]);
    expect(bars).toEqual([0, second, second, second, third]);
    expect([stillUploading, said]).toEqual([false, "Upload finished."]);
});

it("stops at once and names the file when the server has no room for it", async () => {
    const { sent, said } = await importSave(() => "QUOTA_EXCEEDED");
    expect(sent).toEqual([0]);
    expect(said).toBe("Big World.sav: The server has no disk space left for this. Delete old saves, then try again.");
});

it("ends the import when the file changes on disk while it is read", async () => {
    const file = new File(["x"], "Big World.sav");
    file.slice = () => Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) });
    const { sent, stillUploading, said } = await importSave(() => null, file);
    expect([sent, stillUploading, said]).toEqual([[], false, "Big World.sav: Part of the file was lost on the way. Upload it again."]);
});
