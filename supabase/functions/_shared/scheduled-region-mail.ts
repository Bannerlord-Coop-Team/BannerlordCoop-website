import { boundedJson } from "./membership.ts";
import { parseRegionMailClaim, sendRegionClaim, type RegionMailOptions } from "./region-request-notification.ts";

const MAXIMUM_PER_RUN = 6;

/** The hourly Supabase mail job shares the same request claim and address limit as manual sends. */
export function createScheduledRegionMail(options: RegionMailOptions & {
    supabaseUrl: string; serviceKey: string; fetch: typeof fetch;
}) {
    async function rpc(name: string, body: Record<string, string>) {
        const response = await options.fetch(new URL(`/rest/v1/rpc/${name}`, options.supabaseUrl), {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
            headers: { apikey: options.serviceKey, authorization: `Bearer ${options.serviceKey}`, "content-type": "application/json" },
            body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error("region_mail_rpc_failed");
        return await boundedJson(response, 2_048);
    }
    return async () => {
        for (let attempt = 0; attempt < MAXIMUM_PER_RUN; attempt++) {
            const raw = await rpc("claim_region_capacity_notification", {});
            if (raw === null) return;
            const claim = parseRegionMailClaim(raw);
            if (claim === null) throw new Error("invalid_region_mail_claim");
            const outcome = await sendRegionClaim(claim, options);
            if (await rpc("settle_region_capacity_notification", { p_request: claim.requestId, p_delivery: claim.deliveryId, p_outcome: outcome }) !== true) {
                throw new Error("unconfirmed_region_mail_settlement");
            }
        }
    };
}
