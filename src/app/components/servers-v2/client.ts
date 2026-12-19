import { readErrorCode, type V2ErrorCode } from "@/app/lib/control-plane-v2/contract";

/** `saveName` is the missing world of a SAVE_NOT_FOUND; no other error has one. */
export type V2Result<T> = { ok: true; data: T } | { ok: false; code: V2ErrorCode; saveName?: string };

/** Calls one of the website's V2 routes; every failure, including a lost connection, becomes an error code. */
export async function requestV2<T>(serverGuid: string, path: string, method = "GET", body?: object | string): Promise<V2Result<T>> {
    try {
        const response = await fetch(`/api/v2/servers/${serverGuid}${path && `/${path}`}`, {
            method,
            cache: "no-store",
            ...(body === undefined ? {} : { body: typeof body === "string" || body instanceof Blob ? body : JSON.stringify(body) }),
        });
        const text = await response.text();
        if (!response.ok) return { ok: false, code: parseError(text), saveName: parseSaveName(text) };
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, code: "UNAVAILABLE" };
    }
}

/** The error code inside a failed reply, which may not be JSON when a proxy answered. */
export function parseError(text: string): V2ErrorCode {
    try {
        return readErrorCode(JSON.parse(text));
    } catch {
        return "UNAVAILABLE";
    }
}

/** The world a failed reply names, if any. */
function parseSaveName(text: string): string | undefined {
    try {
        return (JSON.parse(text) as { save_name?: string } | null)?.save_name;
    } catch {
        return undefined;
    }
}
