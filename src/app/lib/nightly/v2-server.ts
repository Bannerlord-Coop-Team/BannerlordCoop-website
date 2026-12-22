import "server-only";
import { signedInAccessToken } from "../auth/signed-in-access-token";
import { getSupabaseServerClient } from "../supabase/server";
import { readNightlyV2Config } from "./config";
import { reportAuthUnavailable, reportConfigInvalid } from "./diagnostics";
import { globalFetch, logError } from "./server-effects";
import { createNightlyV2Client, type NightlyV2Client } from "./v2-client";

/**
 * Composition root: the v2 client for the signed-in website account, or null when nobody is signed in. While Auth cannot
 * say who is signed in, every call of the client fails, so the pages and actions show their generic error.
 */
export async function getNightlyV2Client(): Promise<NightlyV2Client | null> {
    const { auth } = await getSupabaseServerClient();
    let accessToken: string | null;
    try {
        accessToken = await signedInAccessToken(auth);
    } catch (error) {
        reportAuthUnavailable(logError, error);
        return createNightlyV2Client(null, "", globalFetch, logError);
    }
    if (accessToken === null) return null;
    const result = readNightlyV2Config({
        NIGHTLY_V2_FUNCTION_URL: process.env.NIGHTLY_V2_FUNCTION_URL,
        NIGHTLY_WEBSITE_KEY: process.env.NIGHTLY_WEBSITE_KEY,
        NODE_ENV: process.env.NODE_ENV,
    });
    if (result.ok) return createNightlyV2Client(result.config, accessToken, globalFetch, logError);
    reportConfigInvalid(logError, result.setting);
    return createNightlyV2Client(null, accessToken, globalFetch, logError);
}
