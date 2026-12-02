import { hostingRegionLabel, isRegionKey } from "./hosting-regions.ts";
import { hasExactKeys, isRecord } from "./dto-validation.ts";
import { boundedJson } from "./membership.ts";
import { isEmailAddress, SmtpDeliveryUnknownError, type SmtpMessage } from "./smtp.ts";

/** Internal HTTP calls from the existing authenticated administrator relay. */
export type ControlPlaneCall = (operation: string, input: Record<string, unknown>) => Promise<{ status: number; body: unknown }>;
export type RegionRequestNotificationOutcome =
    | { ok: true; result: { requestId: string; notifiedAt: string; sent: boolean } }
    | { ok: false; status: number; error: { code: string; message: string; retryable: boolean } };
export type RegionRequestNotifier = (input: unknown, call: ControlPlaneCall) => Promise<RegionRequestNotificationOutcome>;
type Sender = { from: string; fromName?: string };
export type RegionMailClaim = { requestId: string; region: string; requesterEmail: string; deliveryId: string };
export type RegionMailOutcome = "sent" | "rejected" | "unknown";
export type RegionMailOptions = Sender & { siteUrl: string; send: (message: SmtpMessage) => Promise<void>; log?: (code: string) => void };
export type RegionMailDatabase = { supabaseUrl: string; serviceKey: string; fetch: typeof fetch };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const isStamp = (value: unknown): value is string => typeof value === "string" && STAMP.test(value) && Number.isFinite(Date.parse(value));

export function regionCapacityMessage(claim: Pick<RegionMailClaim, "region" | "requesterEmail">, siteUrl: string, sender: Sender): SmtpMessage {
    const label = hostingRegionLabel(claim.region);
    return {
        from: sender.from,
        ...(sender.fromName === undefined ? {} : { fromName: sender.fromName }),
        to: [claim.requesterEmail],
        subject: `[BannerlordCoop] Server capacity available: ${label}`,
        text: [
            `Good news! Server capacity is now available in ${label}, the region you requested.`,
            "",
            `Head to ${siteUrl}/servers to set up your server.`,
            "",
            "You are receiving this because you requested a managed server region on Bannerlord Co-op.",
        ].join("\n"),
    };
}

export function parseRegionMailClaim(value: unknown): RegionMailClaim | null {
    if (!isRecord(value) || !hasExactKeys(value, ["requestId", "deliveryId", "requesterEmail", "region"])) return null;
    const { requestId, deliveryId, requesterEmail, region } = value;
    if (!isId(requestId) || !isId(deliveryId) || !isEmailAddress(requesterEmail) || !isRegionKey(region)) return null;
    return { requestId, deliveryId, requesterEmail, region };
}

/** Both manual and scheduled delivery use the same message and report sanitized failure classes. */
export async function sendRegionClaim(claim: RegionMailClaim, options: RegionMailOptions): Promise<RegionMailOutcome> {
    try {
        await options.send(regionCapacityMessage(claim, options.siteUrl, options));
        return "sent";
    } catch (error) {
        const unknown = error instanceof SmtpDeliveryUnknownError;
        (options.log ?? console.error)(unknown ? "region_mail_acceptance_unknown" : "region_mail_rejected");
        return unknown ? "unknown" : "rejected";
    }
}

/** Sends only after a fresh administrator check and an atomically acquired delivery attempt. */
export function createRegionRequestNotifier(options: RegionMailOptions & RegionMailDatabase): RegionRequestNotifier {
    return async (input, call) => {
        if (!isRecord(input) || Object.keys(input).some(key => !["requestId", "expectedNotifiedAt", "expectedReviewId"].includes(key))
            || !isId(input.requestId) || (input.expectedNotifiedAt != null && !isStamp(input.expectedNotifiedAt))
            || (input.expectedReviewId != null && !isId(input.expectedReviewId))) {
            return failure(400, "invalid_request", "The notification request is invalid.", false);
        }
        const requestId = input.requestId.toLowerCase();
        const reply = await call("claim-region-request-delivery", { requestId,
            expectedNotifiedAt: input.expectedNotifiedAt ?? null, expectedReviewId: input.expectedReviewId ?? null });
        if (reply.status >= 400) {
            if (reply.status === 403) return failure(403, "forbidden", "Current administrator access is required.", false);
            if (reply.status === 400) return failure(503, "notifications_unavailable", "Region notifications are unavailable until the ControlPlane update is active.", false);
            return failure(reply.status, "notify_unavailable", "This request changed, has no current verified address, or was recently attempted. Refresh the list before trying again.", false);
        }
        const handle = isRecord(reply.body) && reply.body.ok === true ? reply.body.result : null;
        if (!isRecord(handle) || !hasExactKeys(handle, ["requestId", "deliveryId"]) || handle.requestId !== requestId || !isId(handle.deliveryId)) {
            return failure(502, "invalid_response", "The notification claim could not be confirmed.", false);
        }
        const deliveryId = handle.deliveryId;
        const message = await readRegionMailRpc(options, "read_admin_region_notification_message", { p_request: requestId, p_delivery: deliveryId })
            .then(parseRegionMailClaim, () => null);
        const outcome = message?.requestId === requestId && message.deliveryId === deliveryId
            ? await sendRegionClaim(message, options) : "rejected";
        const settlement = await call("settle-region-request-delivery", { requestId, deliveryId, outcome }).catch(() => null);
        if (settlement === null || settlement.status !== 200 || !isRecord(settlement.body)
            || settlement.body.ok !== true || !isRecord(settlement.body.result)) {
            (options.log ?? console.error)("region_mail_settlement_unconfirmed");
            return failure(502, "notification_unknown", "Delivery could not be confirmed. Refresh the request list.", false);
        }
        if (outcome === "unknown") return failure(502, "notification_unknown", "Delivery could not be confirmed. Refresh the request list.", false);
        if (outcome === "rejected") return failure(502, "notification_failed", "The notification email could not be sent. Refresh the list before trying again.", false);
        const notifiedAt = settlement.body.result.notifiedAt;
        if (!isStamp(notifiedAt)) return failure(502, "invalid_response", "The notification timestamp could not be confirmed.", false);
        return { ok: true, result: { requestId, notifiedAt, sent: true } };
    };
}

export async function readRegionMailRpc(database: RegionMailDatabase, name: string, body: Record<string, string>, optional = false) {
    const response = await database.fetch(new URL(`/rest/v1/rpc/${name}`, database.supabaseUrl), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { apikey: database.serviceKey, authorization: `Bearer ${database.serviceKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
    });
    if (response.ok) return await boundedJson(response, 2_048);
    if (optional && response.status === 404) {
        const error = await boundedJson(response, 2_048);
        if (isRecord(error) && error.code === "PGRST202") return null;
    } else {
        void response.body?.cancel().catch(() => undefined);
    }
    throw new Error("region_mail_rpc_failed");
}

function failure(status: number, code: string, message: string, retryable: boolean): RegionRequestNotificationOutcome {
    return { ok: false, status, error: { code, message, retryable } };
}
