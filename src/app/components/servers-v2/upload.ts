import { V2_MAX_PIECE_BYTES, type V2ErrorCode, type V2UploadArea } from "@/app/lib/control-plane-v2/contract";
import { requestV2, type V2Result } from "./client";

/** Waits before a failed piece is sent again, about five minutes in all, so a router may restart; after the last one the upload has failed. */
const RETRY_AFTER_SECONDS = [1, 2, 5, 10, 20, 30, 60, 60, 60, 60];
/** Wait while another operation runs on the server, which can take many minutes; the upload goes on after it. */
const BUSY_SECONDS = 20;
/** Failures that can pass by themselves; every other one is the API's final answer. */
const PASSING: readonly V2ErrorCode[] = ["UNAVAILABLE", "HOST_UNREACHABLE", "INTERNAL", "RUNTIME_FAILURE", "UPLOAD_BROKEN"];

/** What to upload and the name it gets on the server. */
export type NamedFile = { name: string; file: Blob };

/** Uploads one file in pieces. It replaces one of its name, and only once all of it has arrived; `onArrived` gets the size of each piece that did.
 * Once `left` is aborted no more is sent, and the server deletes the rest. */
export async function uploadFile(serverGuid: string, area: V2UploadArea, { name, file }: NamedFile, left: AbortSignal, onArrived: (bytes: number) => void): Promise<V2Result<null>> {
    const path = `uploads/${crypto.randomUUID()}`;
    let offset = 0;
    do {
        // Null when the file changed on disk since it was chosen, as a running game's autosave does.
        const bytes = await file.slice(offset, offset + V2_MAX_PIECE_BYTES).arrayBuffer().catch(() => null);
        if (bytes === null) return { ok: false, code: "UPLOAD_BROKEN" };
        const piece = new Blob([bytes]);
        const place = new URLSearchParams({ area, file_name: name, size: `${file.size}`, offset: `${offset}`, sha256: await sha256(bytes) });
        const result = await sendPiece(serverGuid, `${path}?${place}`, piece, left);
        if (!result.ok) return result;
        onArrived(piece.size);
        offset += piece.size;
    } while (offset < file.size);
    return { ok: true, data: null };
}

/** Sends one piece, again and again while its failure can pass. */
async function sendPiece(serverGuid: string, path: string, piece: Blob, left: AbortSignal): Promise<V2Result<null>> {
    let failures = 0;
    while (true) {
        if (left.aborted) return { ok: false, code: "UNAVAILABLE" };
        const result = await requestV2<null>(serverGuid, path, "PUT", piece);
        if (result.ok) return result;
        if (result.code === "BUSY") {
            await wait(BUSY_SECONDS);
            continue;
        }
        if (!PASSING.includes(result.code) || failures === RETRY_AFTER_SECONDS.length) return result;
        await wait(RETRY_AFTER_SECONDS[failures]);
        failures += 1;
    }
}

/** Resolves after a number of seconds. */
function wait(seconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, seconds * 1_000));
}

/** The checksum by which the server recognises a damaged piece. */
async function sha256(bytes: ArrayBuffer): Promise<string> {
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
