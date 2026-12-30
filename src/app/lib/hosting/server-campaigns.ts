import { MyServersApiError, requestMyServersApi } from "./my-servers";
import {
    parseCampaignPage,
    parseCampaignResetResult,
    parseCampaignResetStatus,
    parseCampaignSelection,
    type CampaignMutation,
    type CampaignPage,
    type CampaignResetResult,
    type CampaignResetStatus,
    type CampaignSelection,
    type CampaignSummary,
} from "../../../../supabase/functions/_shared/server-campaign-contract";
import { requireUuid } from "../../../../supabase/functions/_shared/server-file-contract";

const PAGE_LIMIT = 50;
const MAXIMUM_PAGES = 4;

/** Every campaign registered for the server plus the current selection, newest first. */
export async function listMyServerCampaigns(accessToken: string, serverId: string): Promise<Omit<CampaignPage, "nextCursor">> {
    const items: CampaignSummary[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    let head: CampaignPage | null = null;
    let includeModIds = true;
    for (let page = 0; page < MAXIMUM_PAGES; page += 1) {
        const read = () => requestMyServersApi(accessToken, {
            method: "GET",
            configureEndpoint(url) {
                url.searchParams.set("resource", "saves");
                if (includeModIds) url.searchParams.set("includeModIds", "true");
                url.searchParams.set("serverId", serverId);
                url.searchParams.set("limit", String(PAGE_LIMIT));
                if (cursor !== null) url.searchParams.set("cursor", cursor);
            },
        });
        const current = parseCampaignPage(await read().catch(error => {
            // An older Edge or control plane rejects the extra field. Retry only this read in its original shape.
            if (!includeModIds || !(error instanceof MyServersApiError) || !error.parsedEnvelope || error.retryable
                || error.status !== 400 || error.code !== "invalid_request") throw error;
            includeModIds = false;
            return read();
        }));
        if (current.serverId !== serverId) throw new Error("Campaign page belongs to another server");
        head ??= current;
        for (const item of current.items) {
            if (seen.has(item.saveId)) throw new Error("Duplicate campaign");
            seen.add(item.saveId); items.push(item);
        }
        if (current.nextCursor === null) return { serverId, updatedAt: head.updatedAt, activeSaveId: head.activeSaveId, items };
        cursor = current.nextCursor;
    }
    throw new MyServersApiError("response_too_large", "The campaign list exceeds the supported page limit.");
}

export async function selectMyServerCampaign(accessToken: string, requestId: string, input: Extract<CampaignMutation, { action: "select-save" }>): Promise<CampaignSelection> {
    const selection = parseCampaignSelection(await requestMyServersApi(accessToken, { method: "POST", body: JSON.stringify(input), requestId }));
    if (selection.serverId !== input.serverId) throw new Error("Campaign selection belongs to another server");
    return selection;
}

export async function resetMyServerCampaign(accessToken: string, requestId: string, input: Extract<CampaignMutation, { action: "reset-campaign" }>): Promise<CampaignResetResult> {
    return parseCampaignResetResult(await requestMyServersApi(accessToken, { method: "POST", body: JSON.stringify(input), requestId }));
}

/** A missing reader on an older CP/Edge is distinct from a failed reset or an unavailable response. */
export async function getMyServerCampaignResetStatus(accessToken: string, serverId: string, jobId: string): Promise<CampaignResetStatus | null> {
    try { requireUuid(serverId); requireUuid(jobId); }
    catch { throw new MyServersApiError("invalid_request", "Invalid campaign reset status request."); }
    let result: unknown;
    try {
        result = await requestMyServersApi(accessToken, { method: "GET", includeModRemoval: true, configureEndpoint(endpoint) {
            endpoint.searchParams.set("resource", "reset-campaign-status");
            endpoint.searchParams.set("serverId", serverId);
            endpoint.searchParams.set("jobId", jobId);
        } });
    } catch (error) {
        // Older HTTP parsers reject the unknown operation as invalid_request; older IPC readers use operation_unavailable.
        if (error instanceof MyServersApiError && error.parsedEnvelope && !error.retryable && error.operationId === undefined
            && ["invalid_request", "operation_unavailable"].includes(error.code)) return null;
        throw error;
    }
    try { return parseCampaignResetStatus(result, serverId, jobId); }
    catch { throw new MyServersApiError("invalid_response", "The campaign reset status could not be verified."); }
}
