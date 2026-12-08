import {
    ControlPlaneAdminError, decodeControlPlaneAdminResponse, sendControlPlaneAdmin,
} from "../../../../supabase/functions/_shared/control-plane-admin-protocol";

export { ControlPlaneAdminError, decodeControlPlaneAdminResponse };
export const CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS = 90_000;

/** Sends one operation to `control-plane-admin` from the browser and decodes its result, or throws a `ControlPlaneAdminError`. */
export async function requestControlPlaneAdmin<T>(options: {
    accessToken: string;
    operation: string;
    input?: unknown;
    requestId?: string;
    signal?: AbortSignal;
}): Promise<T> {
    const { endpoint, publishableKey } = controlPlaneAdminEndpoint();
    return sendControlPlaneAdmin<T>({
        ...options, fetch, endpoint, publishableKey,
        timeoutMilliseconds: CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS,
    });
}

/** The configured Supabase origin's `control-plane-admin` URL and publishable key, or a `control_plane_not_configured` refusal. */
function controlPlaneAdminEndpoint() {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
    if (!raw || !publishableKey) throw new ControlPlaneAdminError(
        "control_plane_not_configured",
        "Supabase is not configured.",
    );
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.pathname !== "/") {
        throw new ControlPlaneAdminError("control_plane_not_configured", "The Supabase URL must be an HTTPS origin.");
    }
    if (url.username || url.password || url.search || url.hash) {
        throw new ControlPlaneAdminError("control_plane_not_configured", "The Supabase URL is invalid.");
    }
    if (publishableKey.length < 20 || publishableKey.length > 4_096) {
        throw new ControlPlaneAdminError("control_plane_not_configured", "The Supabase key is invalid.");
    }
    url.pathname = "/functions/v1/control-plane-admin";
    return { endpoint: url, publishableKey };
}
