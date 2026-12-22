import { isLoopbackHostname } from "@/app/lib/control-plane/loopback-origin";
import { z } from "zod";

// Clients name themselves by the URL of a metadata document they publish (Client ID Metadata Documents).
// Only these publishers are trusted, so nobody can pose as one, collect a code elsewhere or make the website fetch another address.
const TRUSTED_CLIENT_DOCUMENTS = ["https://claude.ai/oauth/", "https://chatgpt.com/oauth/"];
const DOCUMENT_TIMEOUT_MS = 5_000;

const clientDocument = z.object({ client_id: z.string(), client_name: z.string().trim().min(1), redirect_uris: z.array(z.url()).min(1) });

/** An app that connects agents, as its publisher describes it. */
export type OAuthClient = { id: string; name: string; redirectUris: readonly string[] };

/** Loads a trusted client's published document; null for an untrusted publisher, throws when a trusted document cannot be read. */
export async function loadOAuthClient(clientId: string, fetchDocument: typeof fetch = fetch): Promise<OAuthClient | null> {
    if (!isTrustedClient(clientId)) return null;
    // `manual` leaves a redirect as a non-200 answer, so the document always comes from the trusted address itself.
    const response = await fetchDocument(clientId, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS) });
    if (response.status !== 200) throw new Error(`The client document answered HTTP ${response.status}.`);
    const document = clientDocument.parse(await response.json());
    if (document.client_id !== clientId) throw new Error("The client document names another client.");
    return { id: clientId, name: document.client_name, redirectUris: document.redirect_uris };
}

/** Whether a client id is a URL, already in normal form, under a trusted publisher's OAuth path. */
function isTrustedClient(clientId: string): boolean {
    return URL.canParse(clientId) && new URL(clientId).href === clientId && TRUSTED_CLIENT_DOCUMENTS.some((prefix) => clientId.startsWith(prefix));
}

/** Whether the client published this redirect address. An app on the administrator's own computer may use any port (RFC 8252). */
export function isRegisteredRedirect(client: OAuthClient, redirectUri: string): boolean {
    if (client.redirectUris.includes(redirectUri)) return true;
    if (!isLoopbackRedirect(redirectUri)) return false;
    const requested = withoutPort(redirectUri);
    return client.redirectUris.some((registered) => isLoopbackRedirect(registered) && withoutPort(registered) === requested);
}

/** Whether a redirect address is a plain HTTP server on the administrator's own computer. */
export function isLoopbackRedirect(redirectUri: string): boolean {
    if (!URL.canParse(redirectUri)) return false;
    const { protocol, hostname } = new URL(redirectUri);
    return protocol === "http:" && isLoopbackHostname(hostname);
}

/** A URL in normal form with its port dropped. */
function withoutPort(value: string): string {
    const url = new URL(value);
    url.port = "";
    return url.href;
}
