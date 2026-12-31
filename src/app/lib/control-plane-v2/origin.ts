/** `URL.hostname` spellings of this PC; an IPv6 hostname keeps its brackets. */
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Thrown when `CONTROL_PLANE_V2_ORIGIN` is set to anything other than a bare absolute HTTPS (or `next dev` loopback HTTP) origin. */
export class ControlPlaneV2OriginError extends Error {
    constructor() {
        super("CONTROL_PLANE_V2_ORIGIN must be an absolute https:// origin (http:// only for a loopback host under next dev) without credentials, path, query or fragment.");
        this.name = "ControlPlaneV2OriginError";
    }
}

/** Resolves the server-only Control Plane V2 origin: null when unset, which turns every /v2 page off; anything invalid throws.
 * There is deliberately no default, so V2 can never reach a production address by accident. */
export function controlPlaneV2Origin(
    raw: string | undefined = process.env.CONTROL_PLANE_V2_ORIGIN, nodeEnv: string | undefined = process.env.NODE_ENV,
): string | null {
    if (raw === undefined || raw === "") return null;
    const origin = parseBareOrigin(raw, nodeEnv);
    if (origin === null) throw new ControlPlaneV2OriginError();
    return origin;
}

/** The origin of `raw` when it is nothing but an absolute HTTPS (or `next dev` loopback HTTP) origin; null otherwise. */
function parseBareOrigin(raw: string, nodeEnv: string | undefined): string | null {
    if (!URL.canParse(raw)) return null;
    const url = new URL(raw);
    const local = url.protocol === "http:" && nodeEnv === "development" && LOOPBACK_HOSTNAMES.has(url.hostname);
    if (url.protocol !== "https:" && !local) return null;
    // Anything beyond scheme, host and port would show as extra text after the origin.
    return raw === url.origin || raw === `${url.origin}/` ? url.origin : null;
}
