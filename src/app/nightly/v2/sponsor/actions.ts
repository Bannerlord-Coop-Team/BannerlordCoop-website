"use server";

import type { CreateCodeState, RemoveSeatState } from "@/app/lib/nightly/action-result";
import { SEAT_ACCOUNT_FIELD } from "@/app/lib/nightly/form-fields";
import { createV2CodeActionResult, removeV2SeatActionResult } from "@/app/lib/nightly/v2-flows";
import { carryOut } from "../../action-effects";
import { v2ActionRequest } from "../action-request";

/** Rotates the signed-in sponsor's code and returns it for one-time display. */
export async function createV2SponsorCode(): Promise<CreateCodeState> {
    return carryOut(await createV2CodeActionResult(await v2ActionRequest()));
}

/** Removes one sponsored website account, then reloads the portal. */
export async function removeV2SponsoredSeat(_state: RemoveSeatState, form: FormData): Promise<RemoveSeatState> {
    return carryOut(await removeV2SeatActionResult(await v2ActionRequest(), form.get(SEAT_ACCOUNT_FIELD)));
}
