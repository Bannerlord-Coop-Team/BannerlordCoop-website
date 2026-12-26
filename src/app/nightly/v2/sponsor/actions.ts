"use server";

import { getLoginRedirect } from "@/app/lib/auth/redirect";
import type { CreateCodeState, RemoveSeatState } from "@/app/lib/nightly/flows";
import { GENERIC_ERROR_MESSAGE } from "@/app/lib/nightly/messages";
import { nightlyV2ErrorMessage } from "@/app/lib/nightly/v2-messages";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import { redirect } from "next/navigation";
import { submittedFromThisSite } from "../../action-effects";

/** Replaces the signed-in sponsor's code and returns it for one-time display. */
export async function createV2SponsorCode(): Promise<CreateCodeState> {
    if (!(await submittedFromThisSite())) return { code: null, error: GENERIC_ERROR_MESSAGE };
    const client = await getNightlyV2Client();
    if (client === null) redirect(getLoginRedirect("/nightly/v2/sponsor", {}));
    const result = await client.createSponsorCode();
    return result.ok ? { code: result.value, error: null } : { code: null, error: nightlyV2ErrorMessage(result.code) };
}

/** Removes one sponsored website account, then reloads the portal. */
export async function removeV2SponsoredSeat(accountId: string): Promise<RemoveSeatState> {
    if (!(await submittedFromThisSite())) return { error: GENERIC_ERROR_MESSAGE };
    const client = await getNightlyV2Client();
    if (client === null) redirect(getLoginRedirect("/nightly/v2/sponsor", {}));
    const result = await client.removeSeat(accountId);
    if (!result.ok) return { error: nightlyV2ErrorMessage(result.code) };
    redirect("/nightly/v2/sponsor");
}
