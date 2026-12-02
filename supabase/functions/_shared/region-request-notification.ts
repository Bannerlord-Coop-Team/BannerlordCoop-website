import { hostingRegionLabel, isRegionKey } from "./hosting-regions.ts";
import { hasExactKeys, isRecord } from "./dto-validation.ts";
import { isEmailAddress, SmtpDeliveryUnknownError, type SmtpMessage } from "./smtp.ts";

/** Internal HTTP calls from the existing authenticated administrator relay. */
export type ControlPlaneCall = (operation: string, input: Record<string, unknown>) => Promise<{ status: number; body: unknown }>;
export type RegionRequestNotificationOutcome =
    | { ok: true; result: { requestId: string; notifiedAt: string; sent: boolean } }
    | { ok: false; status: number; error: { code: string; message: string; retryable: boolean } };
export type RegionRequestNotifier = (input: unknown, call: ControlPlaneCall) => Promise<RegionRequestNotificationOutcome>;
type Sender = { from: string; fromName?: string };
export type RegionMailClaim = { requestId: string; region: string; requesterEmail: string; deliveryId: string };
export type RegionMailOutcome = "sent" | "retry" | "unknown";
export type RegionMailOptions = Sender & { siteUrl: string; send: (message: SmtpMessage) => Promise<void>; log?: (code: string) => void };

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
        return unknown ? "unknown" : "retry";
    }
}

/** Sends only after a fresh administrator check and an atomically acquired delivery attempt. */
export function createRegionRequestNotifier(options: RegionMailOptions): RegionRequestNotifier {
    return async (input, call) => {
        if (!isRecord(input) || Object.keys(input).some(key => !["requestId", "expectedNotifiedAt", "expectedUnknownId"].includes(key))
            || !isId(input.requestId) || (input.expectedNotifiedAt != null && !isStamp(input.expectedNotifiedAt))
            || (input.expectedUnknownId != null && !isId(input.expectedUnknownId))) {
            return failure(400, "invalid_request", "The notification request is invalid.", false);
        }
        const requestId = input.requestId.toLowerCase();
        const reply = await call("claim-region-request-delivery", { requestId,
            expectedNotifiedAt: input.expectedNotifiedAt ?? null, expectedUnknownId: input.expectedUnknownId ?? null });
        if (reply.status >= 400) {
            return reply.status === 403
                ? failure(403, "forbidden", "Current administrator access is required.", false)
                : failure(reply.status, "notify_unavailable", "This request changed, has no current verified address, or was recently attempted. Refresh the list before trying again.", false);
        }
        const claim = isRecord(reply.body) && reply.body.ok === true ? parseRegionMailClaim(reply.body.result) : null;
        if (claim?.requestId !== requestId) return failure(502, "invalid_response", "The notification claim could not be confirmed.", false);
        const outcome = await sendRegionClaim(claim, options);
        const settlement = await call("settle-region-request-delivery", { requestId, deliveryId: claim.deliveryId, outcome }).catch(() => null);
        if (settlement === null || settlement.status !== 200 || !isRecord(settlement.body)
            || settlement.body.ok !== true || !isRecord(settlement.body.result)) {
            (options.log ?? console.error)("region_mail_settlement_unconfirmed");
            return failure(502, "notification_unknown", "Delivery could not be confirmed. Refresh the request list.", false);
        }
        if (outcome === "unknown") return failure(502, "notification_unknown", "Delivery could not be confirmed. Refresh the request list.", false);
        if (outcome === "retry") return failure(502, "notification_failed", "The notification email could not be sent.", true);
        const notifiedAt = settlement.body.result.notifiedAt;
        if (!isStamp(notifiedAt)) return failure(502, "invalid_response", "The notification timestamp could not be confirmed.", false);
        return { ok: true, result: { requestId, notifiedAt, sent: true } };
    };
}

function failure(status: number, code: string, message: string, retryable: boolean): RegionRequestNotificationOutcome {
    return { ok: false, status, error: { code, message, retryable } };
}
