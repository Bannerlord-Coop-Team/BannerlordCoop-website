import { createBrowserClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const DEFAULT_CONFIGURATION_ERROR = "Authentication is not configured. Add the Supabase environment variables and restart the server.";

let browserClient: ReturnType<typeof createBrowserClient> | undefined;
let verificationClients = 0;

/** Reads the public Supabase URL and key, throwing configurationError when either is missing. */
function publicSupabaseConfig(configurationError: string) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) throw new Error(configurationError);
    return { url, publishableKey };
}

/** Returns the configured browser singleton, allowing callers to localize its configuration error. */
export function getSupabaseBrowserClient(configurationError = DEFAULT_CONFIGURATION_ERROR) {
    const { url, publishableKey } = publicSupabaseConfig(configurationError);
    browserClient ??= createBrowserClient(url, publishableKey);
    return browserClient;
}

/**
 * Creates a client that keeps any session in memory only, so verifying a proof never signs this browser in.
 * Each gets its own storageKey, because auth-js warns about every GoTrueClient that reuses one.
 */
export function createVerificationClient(configurationError = DEFAULT_CONFIGURATION_ERROR) {
    const { url, publishableKey } = publicSupabaseConfig(configurationError);
    return createClient(url, publishableKey, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
            storageKey: `sb-email-verification-${verificationClients++}`,
        },
    });
}
