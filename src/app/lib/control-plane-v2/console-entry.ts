// Runs in front of Next.js, on Cloudflare (cloudflare-worker.mjs) and locally (scripts/dev-server.mjs), because a route
// handler cannot accept a WebSocket. It imports nothing, so it adds next to nothing to every request of the live site.

const CONSOLE_PATH = /^\/api\/v2\/servers\/[^/]+\/console$/u;
const KEY_HEADER = "x-console-entry-key";
const NORMAL = 1000;
const POLICY_VIOLATION = 1008;
const INTERNAL_ERROR = 1011;
/** How long a relay lives before the page must open another, which checks the sign-in again: as long as an access token. */
const LIFETIME_MILLISECONDS = 60 * 60_000;

/** The part of a WebSocket the relay needs, the same on Cloudflare and in the `ws` package. */
export type RelaySocket = Pick<WebSocket, "addEventListener" | "close" | "readyState" | "send">;

/** What the Next.js app answers the entry: where the console is and the token that opens it. */
export type ConsoleTicket = { endpoint: string; token: string };

/** How the place the entry runs in reaches its neighbours. */
export type ConsoleHost = {
    /** Runs a request through the Next.js app. */
    askSite: (request: Request) => Promise<Response>;
    /** Opens the API's WebSocket; fails when the API cannot be reached. */
    connect: (endpoint: string, headers: Record<string, string>) => Promise<RelaySocket>;
};

/** A browser the entry lets in. `cookies` are refreshed sign-in cookies to set, `api` is the API's open socket,
 * and without one `refusal` is the error code that closes the browser's. */
export type ConsoleAdmission = { cookies: string[] } & ({ api: RelaySocket } | { api: null; refusal: string });

/** Whether the request opens the live console of a V2 server; everything else belongs to Next.js. */
export function isConsoleUpgrade(request: Request): boolean {
    return request.headers.get("upgrade")?.toLowerCase() === "websocket" && CONSOLE_PATH.test(new URL(request.url).pathname);
}

/** Whether a request comes from the entry of this very process, which alone may be told a console token. */
export function isFromEntry(request: Request): boolean {
    return request.headers.get(KEY_HEADER) === entryKey();
}

/** Opens the API's console with a ticket the app issues to the signed-in visitor; null when the request must be refused.
 * The sign-in cookie travels with every WebSocket, so a page of another site would otherwise act as its visitor. */
export async function admitConsole(request: Request, host: ConsoleHost): Promise<ConsoleAdmission | null> {
    if (request.headers.get("origin") !== new URL(request.url).origin) return null;
    const reply = await host.askSite(new Request(request.url, {
        headers: { cookie: request.headers.get("cookie") ?? "", [KEY_HEADER]: entryKey() },
    }));
    const cookies = reply.headers.getSetCookie();
    if (!reply.ok) return { api: null, refusal: await errorCode(reply), cookies };
    const { endpoint, token } = await reply.json() as ConsoleTicket;
    try {
        return { api: await host.connect(endpoint, { "X-BannerlordCoop-Console-Token": token }), cookies };
    } catch (error) {
        console.error("The console of Control Plane V2 could not be reached", error);
        return { api: null, refusal: "UNAVAILABLE", cookies };
    }
}

/** Connects both sockets until either ends or their time is up; a refused browser is told why in the close reason. */
export function relayConsole(browser: RelaySocket, admission: ConsoleAdmission): void {
    const { api } = admission;
    if (api === null) return browser.close(POLICY_VIOLATION, admission.refusal);
    forward(browser, api);
    forward(api, browser);
    const expiry = setTimeout(() => [browser, api].forEach((socket) => end(socket, NORMAL, "")), LIFETIME_MILLISECONDS);
    browser.addEventListener("close", () => clearTimeout(expiry));
}

/** Passes every message, all of them text, and the end of one socket on to the other. */
function forward(from: RelaySocket, to: RelaySocket): void {
    from.addEventListener("message", ({ data }) => {
        if (to.readyState === WebSocket.OPEN) to.send(data);
    });
    from.addEventListener("close", ({ code, reason }) => end(to, code, reason));
    from.addEventListener("error", () => end(to, INTERNAL_ERROR, ""));
}

/** Closes a socket that is still open; 1005 and 1006 describe a missing close and cannot be sent. */
function end(socket: RelaySocket, code: number, reason: string): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.close(code === 1005 || code === 1006 ? INTERNAL_ERROR : code, reason);
}

/** A secret only code in this process can read, so a browser that asks for a ticket itself gets nothing. */
function entryKey(): string {
    const shared = globalThis as { consoleEntryKey?: string };
    shared.consoleEntryKey ??= crypto.randomUUID();
    return shared.consoleEntryKey;
}

/** The API's error code of a failed reply; a body without one means something else answered. */
async function errorCode(reply: Response): Promise<string> {
    const body = await reply.json().catch(() => null) as { error_code?: string } | null;
    return body?.error_code ?? "UNAVAILABLE";
}
