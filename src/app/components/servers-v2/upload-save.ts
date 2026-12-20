import { V2_MAX_PIECE_BYTES, type V2ErrorCode } from "@/app/lib/control-plane-v2/contract";
import { requestV2, type V2Result } from "./client";

/** Waits before a failed piece is sent again; after the last one the upload has failed. */
const RETRY_AFTER_SECONDS = [1, 2, 5, 10, 20, 20];
/** Failures that can pass by themselves; every other one is the API's final answer. */
const PASSING: readonly V2ErrorCode[] = ["UNAVAILABLE", "HOST_UNREACHABLE", "BUSY", "INTERNAL", "RUNTIME_FAILURE", "UPLOAD_BROKEN"];

/** Uploads one save in pieces. It replaces a save of that name, and only once all of it has arrived; `onArrived` gets the size of each piece that did. */
export async function uploadSave(serverGuid: string, file: File, onArrived: (bytes: number) => void): Promise<V2Result<null>> {
    const path = `uploads/${crypto.randomUUID()}`;
    let offset = 0;
    do {
        const piece = file.slice(offset, offset + V2_MAX_PIECE_BYTES);
        const checksum = await sha256(piece);
        if (checksum === null) return { ok: false, code: "UPLOAD_BROKEN" };
        const place = new URLSearchParams({ area: "saves", file_name: file.name, size: `${file.size}`, offset: `${offset}`, sha256: checksum });
        const result = await sendPiece(serverGuid, `${path}?${place}`, piece);
        if (!result.ok) return result;
        onArrived(piece.size);
        offset += piece.size;
    } while (offset < file.size);
    return { ok: true, data: null };
}

/** Sends one piece, again and again while its failure can pass. */
async function sendPiece(serverGuid: string, path: string, piece: Blob): Promise<V2Result<null>> {
    let result = await requestV2<null>(serverGuid, path, "PUT", piece);
    for (const seconds of RETRY_AFTER_SECONDS) {
        if (result.ok || !PASSING.includes(result.code)) break;
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
        result = await requestV2<null>(serverGuid, path, "PUT", piece);
    }
    return result;
}

/** The checksum by which the server recognises a damaged piece; null when the file changed on disk since it was chosen, as a running game's autosave does. */
async function sha256(piece: Blob): Promise<string | null> {
    const bytes = await piece.arrayBuffer().catch(() => null);
    if (bytes === null) return null;
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
