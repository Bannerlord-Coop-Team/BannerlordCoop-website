// The Worker Cloudflare runs: OpenNext's generated one, with the V2 live console answered in front of it.
import nextWorker from "./.open-next/worker.js";
import { admitConsole, isConsoleUpgrade, relayConsole } from "./src/app/lib/control-plane-v2/console-entry.ts";

// wrangler.jsonc may bind the Durable Objects OpenNext generates.
export * from "./.open-next/worker.js";

const worker = {
    /** Opens the live console while V2 is configured and hands every other request over untouched. */
    fetch(request, env, context) {
        if (!env.CONTROL_PLANE_V2_ORIGIN || !isConsoleUpgrade(request)) return nextWorker.fetch(request, env, context);
        return acceptConsole(request, (inner) => nextWorker.fetch(inner, env, context));
    },
};
export default worker;

/** Upgrades the browser's request and relays it to the API. */
async function acceptConsole(request, askSite) {
    const admission = await admitConsole(request, { askSite, connect });
    if (admission === null) return new Response(null, { status: 403 });
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    relayConsole(server, admission);
    // Nothing is delivered before this, so the relay misses no message.
    admission.api?.accept();
    const headers = new Headers(admission.cookies.map((cookie) => ["set-cookie", cookie]));
    return new Response(null, { status: 101, webSocket: client, headers });
}

/** Opens a WebSocket with request headers, which Workers do through fetch. */
async function connect(endpoint, headers) {
    const { webSocket, status } = await fetch(endpoint, { headers: { ...headers, Upgrade: "websocket" } });
    if (!webSocket) throw new Error(`The console answered with status ${status}.`);
    return webSocket;
}
