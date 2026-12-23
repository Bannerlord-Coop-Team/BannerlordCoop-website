"use server";

import type { V2ActivateState, V2DeclineState } from "@/app/components/nightly/V2Activation";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import type { ClaimFormState } from "@/app/lib/nightly/flows";
import { SPONSOR_CODE_FIELD } from "@/app/lib/nightly/form-fields";
import { GENERIC_ERROR_MESSAGE } from "@/app/lib/nightly/messages";
import { SPONSORED_APPROVED_PATH } from "@/app/lib/nightly/query-flags";
import { nightlyV2ErrorMessage } from "@/app/lib/nightly/v2-messages";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import { redirect } from "next/navigation";
import { submittedFromThisSite } from "../../action-effects";

/** Approves the installer code as the signed-in website account. */
export async function approveInstaller(userCode: string): Promise<V2ActivateState> {
    if (!(await submittedFromThisSite())) return { kind: "confirm", error: GENERIC_ERROR_MESSAGE };
    const client = await getNightlyV2Client();
    if (client === null) redirect(getLoginRedirect("/nightly/v2/activate", { code: userCode }));
    const result = await client.approveDevice(userCode);
    if (!result.ok) return { kind: "confirm", error: nightlyV2ErrorMessage(result.code) };
    const approval = result.value;
    if (approval.outcome === "needs-sponsor") {
        return { kind: "needs-sponsor", deviceId: approval.deviceId, previousSponsorRevoked: approval.previousSponsorRevoked };
    }
    redirect(approval.outcome === "approved" ? "/nightly/approved" : SPONSORED_APPROVED_PATH);
}

/** Claims a friend's sponsor seat for the waiting device. */
export async function claimV2Seat(deviceId: string, _state: ClaimFormState, form: FormData): Promise<ClaimFormState> {
    if (!(await submittedFromThisSite())) return { error: GENERIC_ERROR_MESSAGE };
    const client = await getNightlyV2Client();
    if (client === null) return { error: nightlyV2ErrorMessage("authorization_expired") };
    const result = await client.claimSponsorship(deviceId, String(form.get(SPONSOR_CODE_FIELD)));
    if (!result.ok) return { error: nightlyV2ErrorMessage(result.code) };
    redirect(SPONSORED_APPROVED_PATH);
}

/** Declines the waiting device for an account without a sponsor, so its installer stops. */
export async function declineInstaller(deviceId: string): Promise<V2DeclineState> {
    if (!(await submittedFromThisSite())) return { error: GENERIC_ERROR_MESSAGE };
    const client = await getNightlyV2Client();
    if (client === null) return { error: nightlyV2ErrorMessage("authorization_expired") };
    const result = await client.declineDevice(deviceId);
    if (!result.ok) return { error: nightlyV2ErrorMessage(result.code) };
    redirect("/nightly/v2/declined");
}
