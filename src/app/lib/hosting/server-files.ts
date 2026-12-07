import { parseServerLogParts, requireServerLogPartFilename, serverLogDownloadHeaders, type ServerLogPartFilename } from "../../../../supabase/functions/_shared/server-log-contract";
import { MyServersApiError, requestMyServersApi, myServersEndpoint } from "./my-servers";
import {
    MAXIMUM_WEB_FILE_RESPONSE_BYTES,
    parseOwnerFileStatus,
    parseOwnerFileResult,
    parseOwnerFileDownload,
    type OwnerFileMutation,
} from "../../../../supabase/functions/_shared/server-file-contract";

export async function getMyServerFiles(accessToken: string, serverId: string) {
    const result = parseOwnerFileStatus(await requestMyServersApi(accessToken, {
        method: "GET",
        configureEndpoint(url) { url.searchParams.set("resource", "files"); url.searchParams.set("serverId", serverId); },
    }));
    if (result.serverId !== serverId) throw new Error("File response belongs to another server");
    return result;
}

function isSaveImportBusy(error: unknown): error is MyServersApiError {
    return error instanceof MyServersApiError && error.parsedEnvelope && error.status === 503
        && error.code === "busy" && error.retryable && error.operationId === undefined;
}

function retryAfterDelay(header: string | null): number {
    const value = header?.trim() ?? "";
    if (/^\d+$/u.test(value)) return Number(value) * 1_000;
    const now = Date.now();
    // The obsolete RFC 850 date uses a rolling 50-year window for its two-digit year.
    const obsolete = /^([A-Za-z]+, \d{2}-[A-Za-z]{3}-)(\d{2})( \d{2}:\d{2}:\d{2} GMT)$/u.exec(value);
    if (obsolete) {
        const [, prefix, shortYear, time] = obsolete;
        const cutoff = new Date(now);
        const cutoffYear = cutoff.getUTCFullYear() + 50;
        cutoff.setUTCFullYear(cutoffYear);
        const year = cutoffYear - (cutoffYear - Number(shortYear)) % 100;
        const candidate = Date.parse(`${prefix}${year}${time}`);
        const timestamp = candidate > cutoff.getTime() ? Date.parse(`${prefix}${year - 100}${time}`) : candidate;
        return Number.isNaN(timestamp) ? 2_000 : Math.max(0, timestamp - now);
    }
    // HTTP also permits an asctime date, whose timezone is implicitly GMT.
    const asctime = /^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/u.test(value);
    const date = asctime ? `${value} GMT` : value;
    const timestamp = asctime || /^[A-Za-z]{3}, .+ GMT$/u.test(date) ? Date.parse(date) : NaN;
    return Number.isNaN(timestamp) ? 2_000 : Math.max(0, timestamp - now);
}

export async function submitMyServerFile(accessToken: string, requestId: string, input: OwnerFileMutation) {
    const body = JSON.stringify(input);
    for (let retry = 0; ; retry++) {
        try {
            const result = parseOwnerFileResult(await requestMyServersApi(accessToken, {
                method: "POST", body, requestId,
                configureEndpoint(url) { url.searchParams.set("resource", "file-transfer"); },
            }));
            if (result === null || result.kind !== "rejected" && (input.action === "import-config" ? result.kind !== "configuration"
                : result.kind !== "job" || result.action !== input.action)) throw new Error("File response does not match the request");
            return result;
        } catch (error) {
            if (input.action !== "import-save" || !isSaveImportBusy(error) || retry >= 3) throw error;
            const delay = retryAfterDelay(error.retryAfter);
            // Leave a long server-directed wait to the owner.
            if (delay > 10_000) throw error;
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
}

export async function getMyServerFileResult(accessToken: string, serverId: string, transferRequestId: string) {
    return parseOwnerFileResult(await requestMyServersApi(accessToken, {
        method: "GET",
        configureEndpoint(url) {
            url.searchParams.set("resource", "file-transfer-status");
            url.searchParams.set("serverId", serverId);
            url.searchParams.set("transferRequestId", transferRequestId);
        },
    }));
}

export async function downloadMyServerSave(accessToken: string, serverId: string, transferRequestId: string) {
    return parseOwnerFileDownload(await requestMyServersApi(accessToken, {
        method: "GET", maximumResponseBytes: MAXIMUM_WEB_FILE_RESPONSE_BYTES,
        configureEndpoint(url) {
            url.searchParams.set("resource", "download-save-export");
            url.searchParams.set("serverId", serverId);
            url.searchParams.set("transferRequestId", transferRequestId);
        },
    }));
}

export type ServerLogDownloadMessages = {
    notFound: string;
    tooLarge: string;
    unavailable: string;
    incomplete: string;
    invalid: string;
    endpoint?: Parameters<typeof myServersEndpoint>[0];
};

const defaultLogMessages: ServerLogDownloadMessages = {
    notFound: "No .log file was found in this server's logs directory.",
    tooLarge: "The latest log exceeds the 100 MiB download limit.",
    unavailable: "The log could not be downloaded. The server may be unavailable; try again.",
    incomplete: "The log download was incomplete. Try again.",
    invalid: "Invalid log download",
};

export async function getMyServerLogParts(accessToken: string, serverId: string, messages: ServerLogDownloadMessages = defaultLogMessages) {
    let result: unknown;
    try {
        result = await requestMyServersApi(accessToken, {
            method: "GET",
            configureEndpoint(url) { url.searchParams.set("resource", "server-log-parts"); url.searchParams.set("serverId", serverId); },
        });
    } catch (error) {
        // Older Website Edge and ControlPlane revisions refuse the new operation before dispatch.
        if (error instanceof MyServersApiError && error.parsedEnvelope && error.status === 400 && error.code === "invalid_request") return [];
        throw new Error(messages.unavailable);
    }
    try { return parseServerLogParts(result); }
    catch { throw new Error(messages.invalid); }
}

// Downloads directly in the browser with injected diagnostics, retaining transport and byte validation.
export async function downloadMyServerLog(
    accessToken: string, serverId: string, messages: ServerLogDownloadMessages = defaultLogMessages, part?: ServerLogPartFilename,
) {
    const { endpoint, publishableKey } = myServersEndpoint(messages.endpoint);
    endpoint.searchParams.set("resource", part === undefined ? "download-server-log" : "download-server-log-part");
    endpoint.searchParams.set("serverId", serverId);
    if (part !== undefined) endpoint.searchParams.set("filename", requireServerLogPartFilename(part));
    const response = await fetch(endpoint, {
        headers: { authorization: `Bearer ${accessToken}`, apikey: publishableKey, accept: "application/octet-stream" },
        cache: "no-store",
    });
    if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (error?.error?.code === "log_not_found") throw new Error(messages.notFound);
        if (error?.error?.code === "log_too_large") throw new Error(messages.tooLarge);
        throw new Error(messages.unavailable);
    }
    const { filename, byteSize } = serverLogDownloadHeaders(response.headers, messages.invalid, part);
    const blob = await response.blob();
    if (blob.size !== byteSize) throw new Error(messages.incomplete);
    return { filename, blob };
}
