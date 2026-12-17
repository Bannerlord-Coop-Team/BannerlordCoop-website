import "server-only";
import type { V2ActionRequest } from "@/app/lib/nightly/v2-flows";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import { submittedFromThisSite } from "../action-effects";

/** Reads what every v2 server action decides on: the origin verdict and the signed-in account's client. */
export async function v2ActionRequest(): Promise<V2ActionRequest> {
    return { sameOrigin: await submittedFromThisSite(), client: await getNightlyV2Client() };
}
