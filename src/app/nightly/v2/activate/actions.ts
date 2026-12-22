"use server";

import type { ClaimFormState } from "@/app/lib/nightly/action-result";
import { SPONSOR_CODE_FIELD, USER_CODE_FIELD } from "@/app/lib/nightly/form-fields";
import {
    approveActionResult,
    claimV2ActionResult,
    declineActionResult,
    type V2ActivateState,
    type V2DeclineState,
} from "@/app/lib/nightly/v2-flows";
import { carryOut } from "../../action-effects";
import { v2ActionRequest } from "../action-request";

/** Approves the submitted installer code as the signed-in website account. */
export async function approveInstaller(_state: V2ActivateState, form: FormData): Promise<V2ActivateState> {
    return carryOut(await approveActionResult(await v2ActionRequest(), form.get(USER_CODE_FIELD)));
}

/** Claims a friend's sponsor seat for the pending device. */
export async function claimV2Seat(deviceId: string, _state: ClaimFormState, form: FormData): Promise<ClaimFormState> {
    return carryOut(await claimV2ActionResult(await v2ActionRequest(), deviceId, form.get(SPONSOR_CODE_FIELD)));
}

/** Declines the pending device for an account without a sponsor. */
export async function declineInstaller(deviceId: string): Promise<V2DeclineState> {
    return carryOut(await declineActionResult(await v2ActionRequest(), deviceId));
}
