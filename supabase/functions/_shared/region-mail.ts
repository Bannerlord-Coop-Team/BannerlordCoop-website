import { isRegionKey } from "./hosting-regions.ts";
import { readBoundedText } from "./edge-http.ts";
import { hasExactKeys, isRecord } from "./dto-validation.ts";
import { regionCapacityMessage } from "./region-request-notification.ts";
import { isEmailAddress, SmtpDeliveryUnknownError, type SmtpMessage } from "./smtp.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const encoder = new TextEncoder();
const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

function equalDigest(left: Uint8Array, right: Uint8Array): boolean {
    let difference = 0;
    for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
    return difference === 0;
}

/** Sends only the fixed capacity email for the scoped ControlPlane caller. */
export function createRegionMailHandler(options: {
    credential: string | undefined;
    sender: { from: string; fromName?: string } | null;
    send: (message: SmtpMessage) => Promise<void>;
}) {
    const secret = options.credential && /^[a-f0-9]{64}$/u.test(options.credential) ? digest(options.credential) : null;
    const headers = { "cache-control": "no-store" };
    return async (request: Request) => {
        const key = request.headers.get("x-region-mail-key") ?? "";
        if (secret === null || key.length !== 64 || !equalDigest(await secret, await digest(key))) {
            return new Response(null, { status: 401, headers });
        }
        if (request.method !== "POST") return new Response(null, { status: 405, headers });
        if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
            return new Response(null, { status: 415, headers });
        }
        const parsed = await readBoundedText(request, 2048).then(raw => JSON.parse(raw) as unknown).catch(() => null);
        if (!isRecord(parsed) || !hasExactKeys(parsed, ["version", "requestId", "deliveryId", "region", "requesterEmail"])
            || parsed.version !== 1 || typeof parsed.deliveryId !== "string" || !UUID.test(parsed.deliveryId)
            || typeof parsed.requestId !== "string" || !UUID.test(parsed.requestId)
            || !isRegionKey(parsed.region) || !isEmailAddress(parsed.requesterEmail)) {
            return new Response(null, { status: 400, headers });
        }
        let outcome: "sent" | "retry" | "unknown" = "retry";
        if (options.sender !== null) {
            try {
                await options.send(regionCapacityMessage({
                    region: parsed.region, requesterEmail: parsed.requesterEmail,
                }, "https://bannerlordcoop.com", options.sender));
                outcome = "sent";
            } catch (error) {
                if (error instanceof SmtpDeliveryUnknownError) outcome = "unknown";
            }
        }
        return Response.json({ version: 1, deliveryId: parsed.deliveryId, outcome }, { headers });
    };
}
