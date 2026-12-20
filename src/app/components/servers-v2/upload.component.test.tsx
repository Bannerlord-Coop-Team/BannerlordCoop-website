import { Blob, Buffer, File } from "node:buffer";
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { V2_MAX_PIECE_BYTES, type V2DisplayStatus, type V2ErrorCode, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { LocalizationProvider } from "@/app/lib/localization/client";
import messages from "@/app/lib/localization/dictionaries/en/server-v2.json";
import { FakeSocket } from "./FakeSocket.test-utils";
import { ServerPage } from "./ServerPage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has neither of these.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); FakeSocket.opened = []; });

const server = { server_guid: "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10", name: "Iron Vale", external_port: 7210, grace_started_at: null, deleted_at: null, crash_notices: [] } as unknown as V2ServerView;
const stopped: V2DisplayStatus = { kind: "STOPPED", active_operation: null, current_step: null, progress_percent: null, exit_code: null, players: null, speed: null, last_operation: null };
/** Two and a half pieces that all differ. */
const bytes = Uint8Array.from({ length: V2_MAX_PIECE_BYTES * 2.5 }, (_, index) => index / 65_521);

type Answer = (offset: number, attempt: number) => V2ErrorCode | null;

/** An API that holds the saves in `saved`; `answer` refuses a piece by its offset and attempt, or lets it arrive. `uploads` holds what arrived, by upload and file. */
function fakeApi(answer: Answer, saved: string[], onPiece: () => void) {
    const sent: number[] = [];
    const uploads: Record<string, Buffer> = {};
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: { body: Blob }) => {
        const url = new URL(address, "https://site.example");
        if (url.pathname.endsWith("/saves")) return Response.json(saved.map((file_name) => ({ file_name, size_bytes: 1 })));
        if (!url.pathname.includes("/uploads/")) return Response.json(url.pathname.endsWith("/backups") ? [] : server);
        const offset = Number(url.searchParams.get("offset"));
        onPiece();
        sent.push(offset);
        const refusal = answer(offset, sent.filter((earlier) => earlier === offset).length);
        if (refusal) return Response.json({ error_code: refusal }, { status: 409 });
        const piece = Buffer.from(await init!.body.arrayBuffer());
        if (createHash("sha256").update(piece).digest("hex") !== url.searchParams.get("sha256")) return Response.json({ error_code: "UPLOAD_BROKEN" }, { status: 409 });
        const upload = `${url.pathname.split("/").at(-1)} ${url.searchParams.get("area")}/${url.searchParams.get("file_name")} ${url.searchParams.get("size")}`;
        uploads[upload] = Buffer.concat([uploads[upload] ?? Buffer.of(), piece]);
        return new Response();
    }));
    return { sent, uploads };
}

type Import = { status?: V2DisplayStatus; file?: File; saved?: string[]; /** What happens while the dialog is open. */ onChosen?: () => void; /** What the live connection says long after the import. */ later?: V2DisplayStatus };

/** Imports a save on the Campaigns tab of a server page and returns what the page says in the end. */
async function importSave(answer: Answer, { status = stopped, file = new File([bytes], "Big World.sav"), saved = [], onChosen = () => {}, later = status }: Import = {}) {
    const bars: number[] = [];
    const container = document.createElement("div");
    const { sent, uploads } = fakeApi(answer, saved, () => bars.push(container.querySelector("progress")!.value));
    // jsdom's own files cannot be read.
    vi.stubGlobal("Blob", Blob);
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("confirm", vi.fn(() => false));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const root = createRoot(container);
    await act(async () => root.render(<LocalizationProvider locale="en" messages={{ "server-v2": messages }}><ServerPage server={server} status={status} isOwner initialTab="campaigns" /></LocalizationProvider>));
    const say = (told: V2DisplayStatus) => act(async () => FakeSocket.opened.at(-1)!.say({ type: "status", console_attached: false, server: told }));
    await say(status);

    const button = () => [...container.querySelectorAll("button")].filter((each) => each.textContent === "Import save").at(-1)!;
    await act(async () => button().click());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    onChosen();
    await act(async () => button().click());
    /** Lets 20 seconds pass, after which the API repeats the status; reading and hashing a piece takes real time meanwhile. */
    const pass = async (told: V2DisplayStatus) => {
        await act(async () => { await vi.advanceTimersByTimeAsync(20_000); await new Promise((resolve) => setImmediate(resolve)); });
        await say(told);
    };
    while (button().disabled) await pass(status);
    await pass(later);
    const said = container.textContent!;
    await act(async () => root.unmount());
    return { sent, bars, uploads, said };
}

it("sends only the piece again that was lost halfway, and moves the bar only for pieces that arrived", async () => {
    const [second, third] = [V2_MAX_PIECE_BYTES, V2_MAX_PIECE_BYTES * 2];
    const { sent, bars, uploads, said } = await importSave((offset, attempt) => offset === second && attempt < 3 ? "UPLOAD_BROKEN" : null);
    expect(sent).toEqual([0, second, second, second, third]);
    expect(bars).toEqual([0, second, second, second, third]);
    expect(said).toContain("Upload finished.");
    expect(Object.keys(uploads)).toEqual([expect.stringMatching(new RegExp(`^[0-9a-f-]{36} saves/Big World.sav ${bytes.length}$`, "u"))]);
    expect(Object.values(uploads)[0].equals(bytes)).toBe(true);
});

it("goes on after another operation on the server, however long that takes", async () => {
    const { sent, said } = await importSave((offset, attempt) => offset === 0 && attempt < 30 ? "BUSY" : null);
    expect([sent.length, said.includes("Upload finished.")]).toEqual([32, true]);
});

it("asks before it replaces a save, also one that appeared after the page listed them", async () => {
    const saved: string[] = [];
    const { sent } = await importSave(() => null, { saved, onChosen: () => saved.push("Big World.sav") });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("will be replaced: Big World.sav."));
    expect(sent).toEqual([]);
});

it("replaces no save of a running server, which would write its own world over it when it stops", async () => {
    const { sent, said } = await importSave(() => null, { status: { ...stopped, kind: "RUNNING" }, saved: ["Big World.sav"] });
    expect(sent).toEqual([]);
    expect(said).toContain("Stop the server before you delete or replace a campaign.");
});

it("gives up at once when the server has no room, and still names the file when its owner comes back later", async () => {
    const { sent, said } = await importSave(() => "QUOTA_EXCEEDED", { later: { ...stopped, kind: "RUNNING" } });
    expect(sent).toEqual([0]);
    expect(said).toContain(`Big World.sav: ${messages["error.QUOTA_EXCEEDED"]}`);
});

it("ends the import when the file changes on disk while it is read", async () => {
    const file = new File(["x"], "Big World.sav");
    file.slice = () => Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) });
    const { sent, said } = await importSave(() => null, { file });
    expect(sent).toEqual([]);
    expect(said).toContain("Big World.sav: Part of the file was lost on the way. Upload it again.");
});
