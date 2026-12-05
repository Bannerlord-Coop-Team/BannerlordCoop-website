import { serverLogDownloadHeaders } from "../../../../supabase/functions/_shared/server-log-contract";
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
            const seconds = error.retryAfter ?? "";
            const delay = /^\d+$/u.test(seconds) ? Number(seconds) * 1_000 : 2_000;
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

// Downloads directly in the browser with injected diagnostics, retaining transport and byte validation.
export async function downloadMyServerLog(accessToken: string, serverId: string, messages: ServerLogDownloadMessages = defaultLogMessages) {
    const { endpoint, publishableKey } = myServersEndpoint(messages.endpoint);
    endpoint.searchParams.set("resource", "download-server-log");
    endpoint.searchParams.set("serverId", serverId);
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
    const { filename, byteSize } = serverLogDownloadHeaders(response.headers, messages.invalid);
    const blob = await response.blob();
    if (blob.size !== byteSize) throw new Error(messages.incomplete);
    return { filename, blob };
}
