import { GatewayError } from "../nightly/http.ts";
import type { V2Context } from "./context.ts";
import { revokeDownloadsForSponsor } from "./downloads.ts";
import { deleteSeatsAndCode } from "./seats.ts";

// Re-checking a sponsor's funding, and revoking one whose funding ended.

/**
 * Re-checks a sponsor's funding and returns whether they are still funded. An unfunded sponsor's seats, code and
 * issued download sessions are deleted; an unreadable funding source throws.
 */
export async function revokeSponsorIfUnfunded(context: V2Context, sponsorId: string): Promise<boolean> {
    if (await context.entitlements.qualifies(sponsorId)) return true;
    await context.db.transaction(async (tx) => {
        // Seats before downloads: a token issue holding a seat (`requireSeat`) commits first, so its download is deleted too.
        await deleteSeatsAndCode(tx, sponsorId);
        await revokeDownloadsForSponsor(tx, sponsorId);
    });
    return false;
}

/** Throws `403 funding_required` for an account that is no longer funded, after revoking it as a sponsor. */
export async function assertFunded(context: V2Context, accountId: string): Promise<void> {
    const stillFunded = await revokeSponsorIfUnfunded(context, accountId);
    if (!stillFunded) throw new GatewayError(403, "funding_required");
}
