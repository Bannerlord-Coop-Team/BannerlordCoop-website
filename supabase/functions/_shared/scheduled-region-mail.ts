import { parseRegionMailClaim, readRegionMailRpc, sendRegionClaim, type RegionMailDatabase, type RegionMailOptions } from "./region-request-notification.ts";

const MAXIMUM_PER_RUN = 6;

/** The hourly Supabase mail job shares the same request claim and address limit as manual sends. */
export function createScheduledRegionMail(options: RegionMailOptions & RegionMailDatabase) {
    return async () => {
        for (let attempt = 0; attempt < MAXIMUM_PER_RUN; attempt++) {
            const raw = await readRegionMailRpc(options, "claim_region_capacity_notification", {}, true);
            if (raw === null) return;
            const claim = parseRegionMailClaim(raw);
            if (claim === null) throw new Error("invalid_region_mail_claim");
            const outcome = await sendRegionClaim(claim, options);
            if (await readRegionMailRpc(options, "settle_region_capacity_notification",
                { p_request: claim.requestId, p_delivery: claim.deliveryId, p_outcome: outcome }) !== true) {
                throw new Error("unconfirmed_region_mail_settlement");
            }
        }
    };
}
