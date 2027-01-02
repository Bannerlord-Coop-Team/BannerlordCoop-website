import { MAXIMUM_CONSOLE_RESPONSE_BYTES, parseConsoleSubmission, parseConsoleReference, parseConsoleReceipt, parseConsoleResult, parseConsoleAcknowledgement, type ConsoleSubmission, type ConsoleReference } from "./server-console-contract.ts";
import { parseReleaseMutation, parseReleaseStatus, type ReleaseMutation } from "./server-release-contract.ts";
import { parseBuildStatus } from "./server-build-contract.ts";
import { parseOwnerSettingsMutation, parseOwnerSettingsResult, type OwnerSettingsMutation } from "./server-settings-contract.ts";
import { serverLogDownloadHeaders } from "./server-log-contract.ts";
import { MAXIMUM_WEB_FILE_REQUEST_BYTES, MAXIMUM_WEB_FILE_RESPONSE_BYTES, parseOwnerFileMutation, parseOwnerFileStatus, parseOwnerFileResult, parseOwnerFileDownload, requireUuid, SaveImportSizeError, type OwnerFileMutation } from "./server-file-contract.ts";
import { parseServerAccessInput, parseServerAccessResult, type ServerAccessInput, parseVisibilityMutation, parseVisibilityResult, type VisibilityMutation } from "./server-visibility-contract.ts";
import { onboardingMutationRequest, onboardingRequestMutation, onboardingSummaryRequest, parseOnboardingMutation, parseOnboardingResult, parseOnboardingSummary, type OnboardingMutationRequest } from "./server-onboarding-contract.ts";
import { parseRunnerConfigurationFile, parseRunnerConfigurationMutation, requireRunnerConfigurationPart, wireRunnerConfigurationFile, type RunnerConfigurationMutation, type RunnerConfigurationPart } from "./server-configuration-contract.ts";
import { CAMPAIGN_MOD_REMOVAL_HEADER, MAXIMUM_CAMPAIGN_LIMIT, parseCampaignMutation, parseCampaignPage, parseCampaignResetResult, parseCampaignResetStatus, parseCampaignSelection } from "./server-campaign-contract.ts";
import { requesterFromToken, type RegionFullEvent, type RegionRequestedEvent } from "./region-alerts.ts";
import { hasExactKeys, isRecord } from "./dto-validation.ts";
import { parseSaveDeletionStatus } from "./server-save-deletion-contract.ts";
import { parseStartCancellationInput, parseStartCancellationResult, type StartCancellationInput } from "./server-start-queue-contract.ts";
import { errorResponse, isControlPlaneEnvelope, readBoundedText, RequestTooLargeError, type ControlPlaneEnvelope } from "./edge-http.ts";
import { createModsForwarder, isModsEdgeRequest } from "./my-servers-mods.ts";

const MAXIMUM_URL_LENGTH = 4_096;
const MAXIMUM_REQUEST_BYTES = 16 * 1_024;
const MAXIMUM_LIST_RESPONSE_BYTES = 8 * 1_048_576;
const MAXIMUM_OPERATION_RESPONSE_BYTES = 64 * 1_024;
const MAXIMUM_LIMIT = 100;
const MAXIMUM_BACKUP_LIMIT = 50;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const SERVER_OPERATIONS = new Set(["start", "stop", "restart-game"]);
const SAFE_STATUS_VALUE = /^[a-z][a-z0-9-]{0,63}$/u;

import { parseServerDeletionInput, parseServerDeletionResult, type ServerDeletionInput } from "./server-deletion-contract.ts";
import { parseSaveGenerationList, parseSaveGenerationRestoreMutation, parseSaveGenerationRestoreResult, type SaveGenerationRestoreMutation } from "./server-save-generation-contract.ts";

export type MyServersHandlerOptions = {
    allowedOrigins: readonly string[];
    controlPlaneUrl: string;
    fetchImplementation?: typeof fetch;
    upstreamTimeoutMilliseconds?: number;
    // Custom-mods routes wait longer than other operations: about 120 s for a chunk relay, 90 s for JSON routes.
    modsJsonTimeoutMilliseconds?: number;
    modsChunkTimeoutMilliseconds?: number;
    // Keeps optional alert work alive after returning the durable receipt.
    waitUntil: (task: Promise<void>) => void;
    // Invoked after the backend durably accepts a new region request; failures never alter the receipt.
    onRegionRequested?: (event: RegionRequestedEvent) => Promise<void>;
    // Invoked when a created server leaves its region without capacity; failures never alter the receipt.
    onRegionFull?: (event: RegionFullEvent) => Promise<void>;
};

type UpstreamRequest =
    | { operation: "cancel-server-start"; input: StartCancellationInput }
    | { operation: "delete-save-status"; input: { serverId: string; jobId: string } }
    | { operation: "reset-campaign-status"; input: { serverId: string; jobId: string; includeModRemoval?: true } }
    | { operation: "save-server-settings"; input: OwnerSettingsMutation }
    | { operation: "console-command"; input: ConsoleSubmission }
    | { operation: "console-command-result" | "acknowledge-console-command"; input: ConsoleReference }
    | { operation: "set-release-channel"; input: Omit<ReleaseMutation, "action"> }
    | { operation: "server-update-status"; input: { serverId: string } }
    | { operation: "server-build-status"; input: { serverId: string } }
    | { operation: "server-files"; input: { serverId: string } }
    | { operation: "my-server-latest-log"; input: { serverId: string; startup?: true } }
    | { operation: "file-transfer-status" | "download-save-export"; input: { serverId: string; transferRequestId: string } }
    | { operation: "file-transfer"; input: OwnerFileMutation }
    | { operation: "configuration-file"; input: { serverId: string; configPart: RunnerConfigurationPart } }
    | { operation: "save-configuration-file"; input: RunnerConfigurationMutation }
    | { operation: "set-server-access"; input: ServerAccessInput }
    | { operation: "set-server-visibility"; input: Omit<VisibilityMutation, "action"> }
    | { operation: "set-server-manager"; input: { serverId: string; managerAccountId: string; enabled: boolean; expectedUpdatedAt: string } }
    | { operation: "dismiss-server-notice"; input: { serverId: string; noticeId: string } }
    // Onboarding sends region keys only; the control plane resolves them against its stored catalog.
    | OnboardingMutationRequest
    | { operation: "my-servers"; input: { cursor: string | null; limit: number } }
    | { operation: "server-backups"; input: { serverId: string; cursor: string | null; limit: number } }
    | { operation: "server-saves"; input: { serverId: string; cursor: string | null; limit: number; includeModIds?: true } }
    | { operation: "server-save-generations"; input: { serverId: string; saveId: string } }
    | { operation: "restore-save-generation"; input: Omit<SaveGenerationRestoreMutation, "action"> }
    | { operation: "select-save"; input: { serverId: string; saveId: string; expectedUpdatedAt: string } }
    | { operation: "delete-save"; input: { serverId: string; saveId: string; expectedUpdatedAt: string; confirmationText: string } }
    | { operation: "reset-campaign"; input: { serverId: string; expectedUpdatedAt: string; warSails?: true } }
    | { operation: "server-backup-status"; input: { serverId: string } }
    | { operation: "server-deletion-status"; input: { serverId: string } }
    | { operation: "update-server"; input: { serverId: string; expectedUpdatedAt: string } }
    | { operation: "delete-server"; input: ServerDeletionInput }
    | {
        operation: "server-operation";
        input: { serverId: string; action: string };
    }
    | { operation: "set-password"; input: { serverId: string; expectedUpdatedAt: string; password: string } }
    | { operation: "create-backup"; input: { serverId: string; expectedUpdatedAt: string } }
    | {
        operation: "restore-backup";
        input: { serverId: string; backupId: string; expectedUpdatedAt: string };
    };

/** Builds the owner my-servers Edge handler: validates each browser request and relays it to its fixed control-plane route. */
export function createMyServersHandler(options: MyServersHandlerOptions) {
    const allowedOrigins = new Set(options.allowedOrigins.map(validateOrigin));
    if (allowedOrigins.size === 0 || allowedOrigins.size !== options.allowedOrigins.length) {
        throw new Error("CONTROL_PLANE_WEB_ORIGINS must contain unique HTTPS origins");
    }
    const controlPlaneEndpoint = new URL(
        "/v1/user/control-plane",
        validateOrigin(options.controlPlaneUrl),
    );
    const fetchImplementation = options.fetchImplementation ?? fetch;
    const upstreamTimeoutMilliseconds = boundedTimeout(options.upstreamTimeoutMilliseconds ?? 30_000);
    const forwardMods = createModsForwarder({
        controlPlaneOrigin: controlPlaneEndpoint.origin,
        fetchImplementation,
        jsonTimeoutMilliseconds: options.modsJsonTimeoutMilliseconds,
        chunkTimeoutMilliseconds: options.modsChunkTimeoutMilliseconds,
    });

    // Sends one request to a control-plane route with the caller's bearer and request ID, never following redirects.
    function sendUpstream(endpoint: URL, token: string, requestId: string, upstream: { method?: "GET" | "POST"; body?: string; accept?: string; signal?: AbortSignal }) {
        return fetchImplementation(endpoint, {
            method: upstream.method ?? "POST",
            redirect: "error",
            headers: {
                authorization: `Bearer ${token}`,
                ...(upstream.accept === undefined ? {} : { accept: upstream.accept }),
                ...(upstream.body === undefined ? {} : { "content-type": "application/json" }),
                "x-request-id": requestId,
            },
            ...(upstream.body === undefined ? {} : { body: upstream.body }),
            signal: upstream.signal ?? AbortSignal.timeout(upstreamTimeoutMilliseconds),
        });
    }

    // Reads the caller's onboarding summary to tell whether a region has no remaining capacity.
    async function regionIsFull(region: string, token: string) {
        const requestId = crypto.randomUUID();
        const response = await sendUpstream(controlPlaneEndpoint, token, requestId, { body: operationBody(requestId, onboardingSummaryRequest()) });
        const envelope = checkedEnvelope(JSON.parse(await readBoundedText(response, MAXIMUM_OPERATION_RESPONSE_BYTES)), requestId, response.ok);
        if (!envelope.ok) throw new Error("Onboarding summary was rejected");
        const summary = parseOnboardingSummary(envelope.result);
        // Paused or blocked provisioning also reports regions unavailable, which is not a capacity signal.
        return summary.unavailableReason === null && summary.regions.some((entry) => entry.region === region && !entry.available);
    }

    function scheduleRegionAlert(task: () => Promise<void>, failureContext: string) {
        const report = (error: unknown) => console.error(`${failureContext}: ${error instanceof Error ? error.message : "unknown error"}`);
        // Handle both task rejection and scheduler failure without changing an accepted receipt.
        try { options.waitUntil(Promise.resolve().then(task).catch(report)); } catch (error) { report(error); }
    }

    return async (request: Request): Promise<Response> => {
        const origin = request.headers.get("origin");
        let requestId = readRequestId(request.headers.get("x-request-id"));
        if (origin !== null && !allowedOrigins.has(origin)) {
            return errorResponse(403, requestId, "origin_forbidden", "The request origin is not allowed.", false);
        }
        const cors = origin === null ? {} : corsHeaders(origin);
        if (request.method === "OPTIONS") {
            if (origin === null) {
                return errorResponse(400, requestId, "origin_required", "An Origin header is required.", false);
            }
            return new Response(null, {
                status: 204,
                headers: { ...cors, "cache-control": "private, no-store", "x-request-id": requestId },
            });
        }
        const token = bearerToken(request.headers.get("authorization"));
        if (token === null) {
            return errorResponse(401, requestId, "unauthenticated", "Authentication is required.", false, cors);
        }
        if (request.url.length > MAXIMUM_URL_LENGTH) {
            return errorResponse(414, requestId, "request_too_large", "The request URL is too large.", false, cors);
        }
        // Mods routes have their own allowlist, body bounds and deadlines, including the only binary PUT.
        if (isModsEdgeRequest(request)) {
            return forwardMods(request, { token, headerRequestId: request.headers.get("x-request-id"), cors });
        }

        let upstreamRequest: UpstreamRequest;
        try {
            upstreamRequest = request.method === "GET"
                ? listRequest(request)
                : request.method === "POST"
                    ? await operationRequest(request)
                    : (() => { throw new MethodNotAllowedError(); })();
            // Durable mutations must retain the caller's UUID for exactly-once handling.
            if (upstreamRequest.operation === "delete-server" || upstreamRequest.operation === "save-server-settings" || upstreamRequest.operation === "set-release-channel" || upstreamRequest.operation === "console-command" || upstreamRequest.operation === "file-transfer" || upstreamRequest.operation === "save-configuration-file" || upstreamRequest.operation === "create-server" || upstreamRequest.operation === "request-region" || upstreamRequest.operation === "set-server-access" || upstreamRequest.operation === "set-server-visibility" || upstreamRequest.operation === "set-server-manager" || upstreamRequest.operation === "update-server" || upstreamRequest.operation === "restore-save-generation" || upstreamRequest.operation === "select-save" || upstreamRequest.operation === "reset-campaign" || upstreamRequest.operation === "dismiss-server-notice") {
                if (!REQUEST_ID.test(request.headers.get("x-request-id") ?? "")) {
                    throw new Error("A mutation request ID is required");
                }
                requestId = requestId.toLowerCase();
            }
        } catch (error) {
            if (error instanceof MethodNotAllowedError) {
                return errorResponse(405, requestId, "method_not_allowed", "Only GET and POST are allowed.", false, cors);
            }
            if (error instanceof SaveImportSizeError) {
                return errorResponse(413, requestId, "payload_too_large", error.message, false, cors);
            }
            if (error instanceof RequestTooLargeError) {
                if (new URL(request.url).searchParams.get("resource") === "file-transfer") {
                    return errorResponse(413, requestId, "payload_too_large", "The JSON request body must be 42 MiB or less.", false, cors);
                }
                return errorResponse(413, requestId, "request_too_large", "The request body is too large.", false, cors);
            }
            if (error instanceof ContentTypeError) {
                return errorResponse(415, requestId, "invalid_content_type", "JSON is required.", false, cors);
            }
            return errorResponse(400, requestId, "invalid_request", "The server request is invalid.", false, cors);
        }

        const isDirectCommand = upstreamRequest.operation === "server-operation";
        const isConfigurationFile = upstreamRequest.operation === "configuration-file" || upstreamRequest.operation === "save-configuration-file";
        let endpoint = controlPlaneEndpoint;
        let upstreamMethod: "GET" | "POST" = "POST";
        let upstreamBody: string | undefined = operationBody(requestId, upstreamRequest);
        if (upstreamRequest.operation === "file-transfer") endpoint = new URL("/v1/user/files", controlPlaneEndpoint);
        if (upstreamRequest.operation === "configuration-file") {
            endpoint = new URL("/api/v1/config", controlPlaneEndpoint);
            endpoint.searchParams.set("serverId", upstreamRequest.input.serverId);
            endpoint.searchParams.set("configPart", upstreamRequest.input.configPart);
            upstreamMethod = "GET";
            upstreamBody = undefined;
        }
        if (upstreamRequest.operation === "save-configuration-file") {
            endpoint = new URL("/api/v1/config", controlPlaneEndpoint);
            upstreamBody = JSON.stringify({ requestId, ...upstreamRequest.input });
        }
        if (upstreamRequest.operation === "server-operation") {
            const command = upstreamRequest.input.action === "restart-game" ? "restart" : upstreamRequest.input.action;
            endpoint = new URL(`/api/v1/${command}`, controlPlaneEndpoint);
            upstreamBody = JSON.stringify({ serverId: upstreamRequest.input.serverId });
        }
        if (upstreamRequest.operation === "my-server-latest-log") {
            endpoint = new URL("/api/v1/logs/latest", controlPlaneEndpoint);
            upstreamBody = JSON.stringify(upstreamRequest.input);
        }
        let upstream: Response;
        try {
            // The log download streams under the caller's own signal; every other request uses the upstream timeout.
            upstream = await sendUpstream(endpoint, token, requestId, {
                method: upstreamMethod,
                body: upstreamBody,
                ...(upstreamRequest.operation === "my-server-latest-log" ? { accept: "application/octet-stream", signal: request.signal } : {}),
            });
        } catch {
            return errorResponse(
                502,
                requestId,
                "control_plane_unavailable",
                "The control plane could not be reached.",
                true,
                cors,
            );
        }

        if (upstreamRequest.operation === "my-server-latest-log" && upstream.ok
            && upstream.headers.get("content-type") === "application/octet-stream") {
            const times: Record<string, string> = {};
            try {
                const log = serverLogDownloadHeaders(upstream.headers);
                if (log.launchAt) times["x-log-launch-at"] = log.launchAt;
                if (log.modifiedAt) times["x-log-modified-at"] = log.modifiedAt;
            }
            catch {
                await upstream.body?.cancel();
                return errorResponse(502, requestId, "invalid_response", "The control plane returned an invalid log download.", false, cors);
            }
            // Stream directly; a 100 MiB log cannot be buffered as base64 on the website worker.
            return new Response(upstream.body, {
                headers: {
                    ...cors, ...times,
                    "cache-control": "private, no-store",
                    "content-type": "application/octet-stream",
                    "content-disposition": upstream.headers.get("content-disposition")!,
                    "content-length": upstream.headers.get("content-length")!,
                    "x-content-type-options": "nosniff",
                    "x-request-id": requestId,
                },
            });
        }

        let retryAfter: string | null = null;
        let responseBody: string;
        let regionRequested: RegionRequestedEvent | null = null;
        let created: RegionFullEvent | null = null;
        try {
            responseBody = await readBoundedText(
                upstream,
                upstreamRequest.operation === "console-command-result" ? MAXIMUM_CONSOLE_RESPONSE_BYTES
                    : upstreamRequest.operation === "download-save-export" ? MAXIMUM_WEB_FILE_RESPONSE_BYTES
                    : upstreamRequest.operation === "my-servers" || upstreamRequest.operation === "server-backups" || upstreamRequest.operation === "server-saves"
                    ? MAXIMUM_LIST_RESPONSE_BYTES
                    : MAXIMUM_OPERATION_RESPONSE_BYTES,
            );
            const parsed: unknown = JSON.parse(responseBody);
            const normalized = isDirectCommand ? directCommandEnvelope(parsed, requestId, upstream.status)
                : isConfigurationFile ? configurationEnvelope(parsed, requestId, upstream.status, upstreamRequest.operation === "save-configuration-file")
                : parsed;
            if (isDirectCommand || isConfigurationFile) responseBody = JSON.stringify(normalized);
            const envelope = checkedEnvelope(normalized, requestId, upstream.ok);
            if (envelope.ok) {
                if (upstreamRequest.operation === "cancel-server-start") {
                    const result = parseStartCancellationResult(envelope.result);
                    if (result.serverId !== upstreamRequest.input.serverId || result.jobId !== upstreamRequest.input.jobId) throw new Error("Mismatched Start cancellation");
                }
                if (upstreamRequest.operation === "my-server-latest-log") {
                    throw new Error("Expected a binary log response");
                }
                if (upstreamRequest.operation === "console-command") parseConsoleReceipt(envelope.result);
                if (upstreamRequest.operation === "console-command-result") parseConsoleResult(envelope.result);
                if (upstreamRequest.operation === "acknowledge-console-command") parseConsoleAcknowledgement(envelope.result);
                if (upstreamRequest.operation === "delete-server") parseServerDeletionResult(envelope.result);
                if (upstreamRequest.operation === "set-password" && (!isRecord(envelope.result) || !hasExactKeys(envelope.result, ["changed", "restartQueued"]) || envelope.result.changed !== true || typeof envelope.result.restartQueued !== "boolean")) throw new Error("Invalid password response");
                if (upstreamRequest.operation === "server-update-status") parseReleaseStatus(envelope.result, upstreamRequest.input.serverId);
                if (upstreamRequest.operation === "server-build-status") parseBuildStatus(envelope.result, upstreamRequest.input.serverId);
                if (upstreamRequest.operation === "delete-save-status") parseSaveDeletionStatus(envelope.result, upstreamRequest.input.serverId, upstreamRequest.input.jobId);
                if (upstreamRequest.operation === "reset-campaign-status") parseCampaignResetStatus(envelope.result, upstreamRequest.input.serverId, upstreamRequest.input.jobId);
                if (upstreamRequest.operation === "server-deletion-status") parseServerDeletionStatus(envelope.result, upstreamRequest.input.serverId);
                if (upstreamRequest.operation === "save-server-settings") parseOwnerSettingsResult(envelope.result, upstreamRequest.input.serverId);
                if (upstreamRequest.operation === "server-files") parseOwnerFileStatus(envelope.result);
                if (upstreamRequest.operation === "server-saves" && parseCampaignPage(envelope.result).serverId !== upstreamRequest.input.serverId) throw new Error("Campaign page belongs to another server");
                if (upstreamRequest.operation === "server-save-generations") {
                    const result = parseSaveGenerationList(envelope.result, upstreamRequest.input.serverId, upstreamRequest.input.saveId);
                    responseBody = JSON.stringify({ ...envelope, result });
                }
                if (upstreamRequest.operation === "restore-save-generation") parseSaveGenerationRestoreResult(envelope.result);
                if (upstreamRequest.operation === "select-save") {
                    const selection = parseCampaignSelection(envelope.result);
                    if (selection.serverId !== upstreamRequest.input.serverId || selection.activeSaveId !== upstreamRequest.input.saveId) throw new Error("Save selection response is invalid");
                }
                if (upstreamRequest.operation === "delete-save" && (!isRecord(envelope.result) || !hasExactKeys(envelope.result, ["action", "jobId", "outcome"]) || envelope.result.action !== "delete-save" || !REQUEST_ID.test(String(envelope.result.jobId)) || (envelope.result.outcome !== "enqueued" && envelope.result.outcome !== "existing"))) throw new Error("Save deletion response is invalid");
                if (upstreamRequest.operation === "reset-campaign") parseCampaignResetResult(envelope.result);
                if (upstreamRequest.operation === "file-transfer" || upstreamRequest.operation === "file-transfer-status") parseOwnerFileResult(envelope.result);
                if (upstreamRequest.operation === "download-save-export") parseOwnerFileDownload(envelope.result);
                if ((upstreamRequest.operation === "configuration-file" || upstreamRequest.operation === "save-configuration-file")
                    && (!isRecord(envelope.result) || envelope.result.configPart !== upstreamRequest.input.configPart)) {
                    throw new Error("Configuration response belongs to another file");
                }
                if (upstreamRequest.operation === "set-server-access") parseServerAccessResult(envelope.result, upstreamRequest.input);
                if (upstreamRequest.operation === "set-server-visibility") {
                    parseVisibilityResult(envelope.result, { action: "set-server-visibility", ...upstreamRequest.input });
                }
                if (upstreamRequest.operation === "dismiss-server-notice" && (!isRecord(envelope.result) || !hasExactKeys(envelope.result, ["dismissed"]) || envelope.result.dismissed !== true)) throw new Error("Invalid notice dismissal response");
                if (upstreamRequest.operation === "set-server-manager" && (!isRecord(envelope.result) || !hasExactKeys(envelope.result, ["changed"]) || typeof envelope.result.changed !== "boolean")) throw new Error("Invalid manager response");
                if (upstreamRequest.operation === "create-server") {
                    const result = parseOnboardingResult(envelope.result, onboardingRequestMutation(upstreamRequest));
                    if (result.action === "create-server") {
                        created = { region: result.region, serverId: result.serverId, createdAt: result.createdAt, requester: requesterFromToken(token) };
                    }
                }
                if (upstreamRequest.operation === "request-region") {
                    const result = parseOnboardingResult(envelope.result, onboardingRequestMutation(upstreamRequest));
                    // A receipt carrying the submitted UUID is a newly accepted request (or its exact replay);
                    // any other UUID is the backend deduplicating an already outstanding request.
                    if (result.action === "request-region" && result.request.requestId.toLowerCase() === requestId) {
                        regionRequested = { requestId, region: result.request.region, createdAt: result.request.createdAt, requester: requesterFromToken(token) };
                    }
                }
            } else if ((upstreamRequest.operation === "file-transfer" || upstreamRequest.operation === "download-save-export"
                || upstreamRequest.operation === "my-server-latest-log")
                && ((upstream.status === 429 && envelope.error.code === "rate_limited")
                    || (upstream.status === 503 && envelope.error.code === "busy"))) {
                retryAfter = upstream.headers.get("retry-after");
            }
        } catch {
            return errorResponse(
                502,
                requestId,
                "invalid_response",
                "The control plane returned an invalid response.",
                true,
                cors,
            );
        }

        if (regionRequested !== null && options.onRegionRequested !== undefined) {
            const event = regionRequested;
            const notify = options.onRegionRequested;
            scheduleRegionAlert(() => notify(event), `Region request alert failed for ${event.requestId}`);
        }
        if (created !== null && options.onRegionFull !== undefined) {
            const event = created;
            const notify = options.onRegionFull;
            scheduleRegionAlert(async () => {
                if (await regionIsFull(event.region, token)) await notify(event);
            }, `Region full check failed for ${event.region}`);
        }

        return new Response(responseBody, {
            status: upstream.status,
            headers: {
                ...cors,
                "cache-control": "private, no-store",
                "content-type": "application/json",
                "x-request-id": requestId,
                ...(retryAfter ? { "retry-after": retryAfter } : {}),
            },
        });
    };
}

/** Maps a GET query to its fixed upstream read; unknown resources and unexpected parameters are rejected. */
function listRequest(request: Request): UpstreamRequest {
    if (request.body !== null) throw new Error("GET requests cannot contain a body");
    const url = new URL(request.url);
    const resourceValues = url.searchParams.getAll("resource");
    if (resourceValues.length > 1) throw new Error("Duplicate resource parameter");
    const resource = resourceValues[0] ?? null;

    if (resource === null) {
        assertQueryParameters(url, ["cursor", "limit"]);
        return {
            operation: "my-servers",
            input: readPageInput(url, MAXIMUM_LIMIT),
        };
    }

    if (resource === "download-server-log" || resource === "download-startup-log") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return { operation: "my-server-latest-log", input: {
            serverId: readServerId(url), ...(resource === "download-startup-log" && { startup: true as const }),
        } };
    }
    if (resource === "files") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return { operation: "server-files", input: { serverId: readServerId(url) } };
    }
    if (resource === "config") {
        assertQueryParameters(url, ["resource", "serverId", "configPart"]);
        const configPart = url.searchParams.get("configPart");
        requireRunnerConfigurationPart(configPart);
        return { operation: "configuration-file", input: { serverId: readServerId(url), configPart } };
    }
    if (resource === "file-transfer-status" || resource === "download-save-export") {
        assertQueryParameters(url, ["resource", "serverId", "transferRequestId"]);
        const transferRequestId = url.searchParams.get("transferRequestId");
        requireUuid(transferRequestId);
        return { operation: resource, input: { serverId: readServerId(url), transferRequestId } };
    }

    if (resource === "saves") {
        assertQueryParameters(url, ["cursor", "limit", "resource", "serverId", "includeModIds"]);
        const include = url.searchParams.get("includeModIds");
        if (include !== null && include !== "true") throw new Error("Invalid campaign mod option");
        return { operation: "server-saves", input: { serverId: readServerId(url), ...readPageInput(url, MAXIMUM_CAMPAIGN_LIMIT),
            ...(include ? { includeModIds: true as const } : {}) } };
    }
    if (resource === "save-generations") {
        assertQueryParameters(url, ["resource", "saveId", "serverId"]);
        const saveId = url.searchParams.get("saveId");
        if (saveId === null || !SERVER_ID.test(saveId)) throw new Error("Invalid save ID");
        return { operation: "server-save-generations", input: { serverId: readServerId(url), saveId } };
    }
    if (resource === "backups") {
        assertQueryParameters(url, ["cursor", "limit", "resource", "serverId"]);
        return {
            operation: "server-backups",
            input: {
                serverId: readServerId(url),
                ...readPageInput(url, MAXIMUM_BACKUP_LIMIT),
            },
        };
    }

    if (resource === "update-status") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return { operation: "server-update-status", input: { serverId: readServerId(url) } };
    }

    if (resource === "build-status") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return { operation: "server-build-status", input: { serverId: readServerId(url) } };
    }

    if (resource === "delete-save-status") {
        assertQueryParameters(url, ["resource", "serverId", "jobId"]);
        const jobId = url.searchParams.get("jobId");
        requireUuid(jobId);
        return { operation: "delete-save-status", input: { serverId: readServerId(url), jobId } };
    }

    if (resource === "reset-campaign-status") {
        assertQueryParameters(url, ["resource", "serverId", "jobId"]);
        const jobId = url.searchParams.get("jobId");
        requireUuid(jobId);
        // Old clients only understand the generic runner refusal.
        const optedIn = request.headers.get(CAMPAIGN_MOD_REMOVAL_HEADER) === "1";
        return { operation: "reset-campaign-status", input: { serverId: readServerId(url), jobId, ...(optedIn && { includeModRemoval: true as const }) } };
    }

    if (resource === "backup-status") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return {
            operation: "server-backup-status",
            input: { serverId: readServerId(url) },
        };
    }

    if (resource === "deletion-status") {
        assertQueryParameters(url, ["resource", "serverId"]);
        return {
            operation: "server-deletion-status",
            input: { serverId: readServerId(url) },
        };
    }

    throw new Error("Unsupported resource");
}

async function operationRequest(request: Request): Promise<UpstreamRequest> {
    const url = new URL(request.url);
    const isFileTransfer = url.searchParams.get("resource") === "file-transfer";
    if (isFileTransfer) assertQueryParameters(url, ["resource"]);
    if (!isFileTransfer && [...url.searchParams.keys()].length !== 0) {
        throw new Error("Operation query parameters are unsupported");
    }
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        throw new ContentTypeError();
    }
    const text = await readBoundedText(request, isFileTransfer ? MAXIMUM_WEB_FILE_REQUEST_BYTES : MAXIMUM_REQUEST_BYTES);
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("Invalid JSON");
    }
    if (isFileTransfer) return { operation: "file-transfer", input: parseOwnerFileMutation(value) };
    if (!isRecord(value) || typeof value.action !== "string") {
        throw new Error("Invalid operation");
    }
    if (value.action === "console-command" || value.action === "console-command-result" || value.action === "acknowledge-console-command") {
        const { action, ...input } = value;
        if (action === "console-command") return { operation: action, input: parseConsoleSubmission(input) };
        return { operation: action, input: parseConsoleReference(input) };
    }
    if (value.action === "save-server-settings") {
        const { action, ...input } = value;
        return { operation: action, input: parseOwnerSettingsMutation(input) };
    }
    if (value.action === "cancel-server-start") {
        const { action, ...input } = value;
        return { operation: action, input: parseStartCancellationInput(input) };
    }
    if (value.action === "save-config") {
        const input: Record<string, unknown> = { ...value };
        delete input.action;
        return { operation: "save-configuration-file", input: parseRunnerConfigurationMutation(input) };
    }
    if (value.action === "set-release-channel") {
        const parsed = parseReleaseMutation(value);
        return { operation: "set-release-channel", input: { serverId: parsed.serverId, releaseChannel: parsed.releaseChannel, expectedUpdatedAt: parsed.expectedUpdatedAt } };
    }
    if (value.action === "set-server-access") {
        const { action, ...input } = value;
        return { operation: action, input: parseServerAccessInput(input) };
    }
    if (value.action === "set-server-visibility") {
        const parsed = parseVisibilityMutation(value);
        return { operation: "set-server-visibility", input: {
            serverId: parsed.serverId, visibility: parsed.visibility, expectedUpdatedAt: parsed.expectedUpdatedAt,
        } };
    }
    if (value.action === "set-server-manager") {
        if (!hasExactKeys(value, ["action", "enabled", "expectedUpdatedAt", "managerAccountId", "serverId"]) || typeof value.serverId !== "string" || !SERVER_ID.test(value.serverId) || typeof value.managerAccountId !== "string" || !SERVER_ID.test(value.managerAccountId) || typeof value.enabled !== "boolean" || typeof value.expectedUpdatedAt !== "string") throw new Error("Invalid manager access request");
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return { operation: "set-server-manager", input: { serverId: value.serverId, managerAccountId: value.managerAccountId, enabled: value.enabled, expectedUpdatedAt: value.expectedUpdatedAt as string } };
    }
    if (value.action === "create-server" || value.action === "request-region") {
        // The browser names only a region key; any other field, including a placement, is rejected.
        return onboardingMutationRequest(parseOnboardingMutation(value));
    }
    if (typeof value.serverId !== "string" || !SERVER_ID.test(value.serverId)) {
        throw new Error("Invalid server ID");
    }
    if (SERVER_OPERATIONS.has(value.action)) {
        if (!hasExactKeys(value, ["action", "serverId"])) {
            throw new Error("Invalid direct command");
        }
        return {
            operation: "server-operation",
            input: {
                serverId: value.serverId,
                action: value.action,
            },
        };
    }
    if (value.action === "dismiss-server-notice") {
        // Dismissal hides one notice for the verified viewer only; the control plane checks current view access.
        if (!hasExactKeys(value, ["action", "noticeId", "serverId"]) || typeof value.noticeId !== "string" || !REQUEST_ID.test(value.noticeId)) {
            throw new Error("Invalid notice dismissal");
        }
        return { operation: "dismiss-server-notice", input: { serverId: value.serverId, noticeId: value.noticeId } };
    }
    if (value.action === "delete-server") {
        const { action, ...input } = value;
        return { operation: action, input: parseServerDeletionInput(input) };
    }

    if (value.action === "set-password") {
        if (!hasExactKeys(value, ["action", "expectedUpdatedAt", "password", "serverId"]) || typeof value.password !== "string" || value.password.length < 1 || value.password.length > 128) throw new Error("Invalid password request");
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return { operation: "set-password", input: { serverId: value.serverId as string, expectedUpdatedAt: value.expectedUpdatedAt as string, password: value.password } };
    }
    if (value.action === "select-save") {
        if (!hasExactKeys(value, ["action", "expectedUpdatedAt", "saveId", "serverId"]) || typeof value.saveId !== "string" || !SERVER_ID.test(value.saveId)) throw new Error("Invalid save selection");
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return { operation: "select-save", input: { serverId: value.serverId, saveId: value.saveId, expectedUpdatedAt: value.expectedUpdatedAt as string } };
    }
    if (value.action === "delete-save") {
        if (!hasExactKeys(value, ["action", "confirmationText", "expectedUpdatedAt", "saveId", "serverId"]) || typeof value.saveId !== "string" || !SERVER_ID.test(value.saveId) || typeof value.confirmationText !== "string" || value.confirmationText.length < 1 || value.confirmationText.length > 48) throw new Error("Invalid save deletion");
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return { operation: "delete-save", input: { serverId: value.serverId, saveId: value.saveId, expectedUpdatedAt: value.expectedUpdatedAt as string, confirmationText: value.confirmationText } };
    }
    if (value.action === "reset-campaign") {
        const parsed = parseCampaignMutation(value);
        if (parsed.action !== "reset-campaign") throw new Error("Invalid campaign reset request");
        // Only a War Sails choice adds the key, so a Classic reset reaches the control plane exactly as before.
        return { operation: "reset-campaign", input: { serverId: parsed.serverId, expectedUpdatedAt: parsed.expectedUpdatedAt, ...(parsed.warSails ? { warSails: true as const } : {}) } };
    }
    if (value.action === "create-backup") {
        if (!hasExactKeys(value, ["action", "expectedUpdatedAt", "serverId"])) {
            throw new Error("Invalid backup operation");
        }
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return {
            operation: "create-backup",
            input: {
                serverId: value.serverId,
                expectedUpdatedAt: value.expectedUpdatedAt as string,
            },
        };
    }
    if (value.action === "restore-backup") {
        if (
            !hasExactKeys(value, ["action", "backupId", "expectedUpdatedAt", "serverId"])
            || typeof value.backupId !== "string"
            || !SERVER_ID.test(value.backupId)
        ) throw new Error("Invalid restore operation");
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return {
            operation: "restore-backup",
            input: {
                serverId: value.serverId,
                backupId: value.backupId,
                expectedUpdatedAt: value.expectedUpdatedAt as string,
            },
        };
    }
    if (value.action === "restore-save-generation") {
        // Only an earlier autosave of the named campaign can be chosen; the control plane checks it is the active save.
        const parsed = parseSaveGenerationRestoreMutation(value);
        return { operation: "restore-save-generation", input: {
            serverId: parsed.serverId, saveId: parsed.saveId, generation: parsed.generation,
            ...(parsed.expectedLastModifiedAt === undefined ? {} : { expectedLastModifiedAt: parsed.expectedLastModifiedAt }),
            expectedUpdatedAt: parsed.expectedUpdatedAt,
        } };
    }
    if (value.action === "update-now") {
        if (!hasExactKeys(value, ["action", "expectedUpdatedAt", "serverId"])) {
            throw new Error("Invalid update operation");
        }
        assertExpectedUpdatedAt(value.expectedUpdatedAt);
        return {
            operation: "update-server",
            input: {
                serverId: value.serverId,
                expectedUpdatedAt: value.expectedUpdatedAt as string,
            },
        };
    }
    throw new Error("Invalid operation action");
}

function assertQueryParameters(url: URL, allowed: readonly string[]) {
    const allowedSet = new Set(allowed);
    for (const key of url.searchParams.keys()) {
        if (!allowedSet.has(key)) throw new Error("Unsupported query parameter");
    }
    for (const key of allowed) {
        if (url.searchParams.getAll(key).length > 1) throw new Error("Duplicate query parameter");
    }
}

function readPageInput(url: URL, maximumLimit: number) {
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === null ? maximumLimit : parseLimit(rawLimit, maximumLimit);
    const cursor = url.searchParams.get("cursor");
    if (cursor !== null && (cursor.length < 1 || cursor.length > 2_048)) {
        throw new Error("Invalid cursor");
    }
    return { cursor, limit };
}

function readServerId(url: URL) {
    const serverId = url.searchParams.get("serverId");
    if (serverId === null || !SERVER_ID.test(serverId)) throw new Error("Invalid server ID");
    return serverId;
}

function parseServerDeletionStatus(value: unknown, requestedServerId: string) {
    if (!isRecord(value) || !hasExactKeys(value, ["job", "operationState", "serverId", "updatedAt"])) {
        throw new Error("Invalid deletion status");
    }
    if (value.serverId !== requestedServerId || typeof value.operationState !== "string"
        || !SAFE_STATUS_VALUE.test(value.operationState)) {
        throw new Error("Invalid deletion status");
    }
    assertExpectedUpdatedAt(value.updatedAt);
    if (value.job === null) return;
    if (!isRecord(value.job) || !hasExactKeys(value.job, ["createdAt", "jobId", "progress", "state", "updatedAt"])) {
        throw new Error("Invalid deletion status job");
    }
    if (typeof value.job.jobId !== "string" || !REQUEST_ID.test(value.job.jobId)
        || typeof value.job.state !== "string"
        || !new Set(["queued", "running", "retry-wait", "succeeded", "failed", "cancelled"]).has(value.job.state)
        || typeof value.job.progress !== "string" || value.job.progress.length < 1 || value.job.progress.length > 256
        || /[\p{Cc}\p{Cf}]/u.test(value.job.progress)) {
        throw new Error("Invalid deletion status job");
    }
    assertExpectedUpdatedAt(value.job.createdAt);
    assertExpectedUpdatedAt(value.job.updatedAt);
}

function assertExpectedUpdatedAt(value: unknown): asserts value is string {
    if (
        typeof value !== "string"
        || value.length > 64
        || !ISO_TIMESTAMP.test(value)
        || !Number.isFinite(Date.parse(value))
    ) throw new Error("Invalid expected update time");
}

function parseLimit(raw: string, maximumLimit: number) {
    if (!/^[1-9][0-9]*$/u.test(raw)) throw new Error("Invalid limit");
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > maximumLimit) throw new Error("Invalid limit");
    return value;
}

function validateOrigin(raw: string): string {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
        throw new Error("Configured origin is invalid");
    }
    return url.origin;
}

function boundedTimeout(value: number) {
    if (!Number.isSafeInteger(value) || value < 1_000 || value > 30_000) throw new Error("Timeout is invalid");
    return value;
}

function readRequestId(value: string | null) {
    return value !== null && REQUEST_ID.test(value) ? value : crypto.randomUUID();
}

function bearerToken(header: string | null) {
    if (header === null || !header.startsWith("Bearer ")) return null;
    const token = header.slice(7);
    return token.length >= 20 && token.length <= 8_192 && !/\s/u.test(token) ? token : null;
}

function corsHeaders(origin: string) {
    return {
        "access-control-allow-headers": "authorization, apikey, content-type, x-chunk-sha256, x-client-info, x-request-id",
        "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
        "access-control-allow-origin": origin,
        "access-control-expose-headers": "x-request-id, content-disposition, content-length, retry-after, x-log-modified-at, x-log-launch-at",
        "access-control-max-age": "600",
        vary: "Origin",
    };
}

// Direct routes have no public operation ID; keep the Edge envelope for website callers.
function directCommandEnvelope(value: unknown, requestId: string, status: number): unknown {
    if (!isRecord(value)) throw new Error("Invalid command response");
    // Authentication/admission failures use the adapter's existing versioned envelope.
    if (value.version !== undefined) {
        if (value.ok !== false || !isControlPlaneEnvelope(value, requestId)) throw new Error("Invalid command error");
        return value;
    }
    if (typeof value.ok !== "boolean") throw new Error("Invalid command response");
    if (!value.ok && value.result === undefined) {
        if (!hasExactKeys(value, ["error", "ok"])) throw new Error("Invalid command error");
        return { version: 1, requestId, ...value };
    }

    const keys = value.ok ? ["ok", "result"] : ["error", "ok", "result"];
    if (!hasExactKeys(value, keys)) throw new Error("Invalid command response");
    if (!isRecord(value.result)) throw new Error("Invalid command result");
    if (!hasExactKeys(value.result, ["exitCode"])) throw new Error("Invalid command result");
    const exitCode = value.result.exitCode;
    if (typeof exitCode !== "number" || !Number.isInteger(exitCode)) throw new Error("Invalid exit code");
    if (exitCode < 0 || exitCode > 255) throw new Error("Invalid exit code");

    if (value.ok) {
        if (status !== 200 || exitCode !== 0) throw new Error("Inconsistent command success");
        return { version: 1, requestId, ok: true, result: { exitCode } };
    }

    if (status !== 409 || exitCode === 0) throw new Error("Inconsistent command failure");
    if (!isRecord(value.error) || value.error.code !== "container_command_failed") throw new Error("Invalid command error");
    return { version: 1, requestId, ok: false, error: {
        code: "container_command_failed", message: `The container command failed with exit code ${exitCode}.`, retryable: false,
    } };
}

// Presents the website's envelope for the direct configuration routes, which answer success without
// a version and may correlate read failures with the adapter's own request ID.
function configurationEnvelope(value: unknown, requestId: string, status: number, expectRequestId: boolean): unknown {
    if (!isRecord(value) || typeof value.ok !== "boolean") throw new Error("Invalid configuration response");
    if (value.ok) {
        if (status !== 200 || !hasExactKeys(value, ["ok", "requestId", "result"])) throw new Error("Invalid configuration response");
        if (expectRequestId && value.requestId !== requestId) throw new Error("Configuration response belongs to another request");
        return { version: 1, requestId, ok: true, result: wireRunnerConfigurationFile(parseRunnerConfigurationFile(value.result)) };
    }
    if (status < 400 || !hasExactKeys(value, ["error", "ok", "requestId", "version"]) || typeof value.requestId !== "string") {
        throw new Error("Invalid configuration error");
    }
    const normalized = { ...value, requestId };
    if (!isControlPlaneEnvelope(normalized, requestId)) throw new Error("Invalid configuration error");
    return normalized;
}

/** Serializes one versioned operation envelope for the control plane's user endpoint. */
function operationBody(requestId: string, request: { operation: string; input: unknown }) {
    return JSON.stringify({ version: 1, requestId, operation: request.operation, input: request.input });
}

/** Validates a correlated control-plane envelope and requires its outcome to agree with the HTTP status. */
function checkedEnvelope(value: unknown, requestId: string, httpOk: boolean): ControlPlaneEnvelope {
    if (!isControlPlaneEnvelope(value, requestId)) throw new Error("Invalid control-plane envelope");
    if (value.ok !== httpOk) throw new Error("Inconsistent envelope status");
    return value;
}

class ContentTypeError extends Error {}
class MethodNotAllowedError extends Error {}
