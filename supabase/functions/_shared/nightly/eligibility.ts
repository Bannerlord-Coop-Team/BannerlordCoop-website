import type { GatewayContext } from "./context.ts";
import { withdrawSponsor } from "./withdrawals.ts";
import { GatewayError } from "./http.ts";
import { qualifiesForNightly } from "./policy.ts";

/**
 * Re-checks a sponsor's live Discord roles and returns whether they still qualify. An ineligible sponsor's
 * grant, seats and sessions are revoked. Discord failures leave every record alone.
 */
export async function revokeSponsorIfIneligible(context: GatewayContext, supporterId: string): Promise<boolean> {
    const member = await context.discord.botGuildMember(supporterId).catch((error: unknown) => {
        throw new GatewayError(503, "entitlement_unavailable", error instanceof GatewayError ? error.upstream : undefined);
    });
    if (qualifiesForNightly(member)) return true;
    await context.db.transaction((tx) => withdrawSponsor(tx, { discord: supporterId }, context.now()));
    return false;
}

/** Throws `403 supporter_role_required` for a sponsor who no longer qualifies, after revoking them. */
export async function assertSponsorEligible(context: GatewayContext, supporterId: string): Promise<void> {
    const stillEligible = await revokeSponsorIfIneligible(context, supporterId);
    if (!stillEligible) throw new GatewayError(403, "supporter_role_required");
}
