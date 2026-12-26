import { readErrorCode, type V2ErrorCode } from "@/app/lib/control-plane-v2/contract";

/** `saveName` is the missing world of a SAVE_NOT_FOUND; no other error has one. */
export type V2Result<T> = { ok: true; data: T } | { ok: false; code: V2ErrorCode; saveName?: string };

/** Calls the website's V2 routes of one server. */
export function requestV2<T>(serverGuid: string, path: string, method = "GET", body?: object): Promise<V2Result<T>> {
    return requestV2Route(`servers/${serverGuid}${path && `/${path}`}`, method, body);
}

/** Calls one of the website's V2 routes; every failure, including a lost connection, becomes an error code. */
export async function requestV2Route<T>(route: string, method = "GET", body?: object): Promise<V2Result<T>> {
    try {
        const response = await fetch(`/api/v2/${route}`, {
            method,
            cache: "no-store",
            ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
        });
        const text = await response.text();
        const reply: unknown = text ? JSON.parse(text) : null;
        if (response.ok) return { ok: true, data: reply as T };
        return { ok: false, code: readErrorCode(reply), saveName: (reply as { save_name?: string } | null)?.save_name };
    } catch {
        // A lost connection, or a reply that is no JSON because a proxy gave it.
        return { ok: false, code: "UNAVAILABLE" };
    }
}

/** Hands the browser a file to download. */
export function saveFile(name: string, content: Blob) {
    const url = URL.createObjectURL(content);
    followLink(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Follows a link as a click would; one the API signed for a file makes the browser download it. */
export function followLink(url: string, download = "") {
    const link = document.createElement("a");
    link.href = url;
    link.download = download;
    link.click();
}
