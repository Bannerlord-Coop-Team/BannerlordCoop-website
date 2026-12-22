import "server-only";
import { signedInAccessToken } from "../auth/signed-in-access-token";
import { getSupabaseServerClient } from "../supabase/server";
import { readNightlyV2Config } from "./config";
import { reportConfigInvalid } from "./diagnostics";
import { globalFetch, logError } from "./server-effects";
import { createNightlyV2Client, type NightlyV2Client } from "./v2-client";

/**
 * Composition root: the v2 client for the signed-in website account, or null when nobody is signed in. Throws while Auth
 * or the session check cannot say who is signed in; src/app/nightly/v2/error.tsx then shows the generic error.
 */
export async function getNightlyV2Client(): Promise<NightlyV2Client | null> {
    const { auth } = await getSupabaseServerClient();
    const accessToken = await signedInAccessToken(auth);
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
