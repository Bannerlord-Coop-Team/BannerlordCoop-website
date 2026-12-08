import {
    ControlPlaneAdminError, controlPlaneAdminRequest, controlPlaneAdminRetryAfter, decodeControlPlaneAdminResponse,
} from "../../../../supabase/functions/_shared/control-plane-admin-protocol";

export { ControlPlaneAdminError, decodeControlPlaneAdminResponse };
export const CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES = 8 * 1_048_576;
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
    const requestId = options.requestId ?? crypto.randomUUID();
    const request = controlPlaneAdminRequest({ ...options, publishableKey, requestId });
    let response: Response;
    try {
        response = await fetch(endpoint, {
            ...request,
            cache: "no-store",
            signal: options.signal
                ? AbortSignal.any([options.signal, AbortSignal.timeout(CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS)])
                : AbortSignal.timeout(CONTROL_PLANE_ADMIN_BROWSER_TIMEOUT_MILLISECONDS),
        });
    } catch {
        throw new ControlPlaneAdminError(
            "control_plane_unavailable",
            "The control plane could not be reached.",
            true,
        );
    }
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES) {
        throw new ControlPlaneAdminError("response_too_large", "The control plane response was too large.");
    }
    return decodeControlPlaneAdminResponse<T>(text, requestId, response.ok, controlPlaneAdminRetryAfter(response));
}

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
