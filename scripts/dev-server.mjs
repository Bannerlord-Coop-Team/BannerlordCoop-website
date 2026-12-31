// `next dev` with the V2 live console answered in front of it, as cloudflare-worker.mjs does on the live site.
// Reads HOSTNAME and PORT from the environment.
import { createServer } from "node:http";
import next from "next";
import { WebSocket, WebSocketServer } from "ws";
import { admitConsole, isConsoleUpgrade, relayConsole } from "../src/app/lib/control-plane-v2/console-entry.ts";

const hostname = process.env.HOSTNAME || "localhost";
const port = Number(process.env.PORT) || 3000;
// Next.js ends every upgrade whose address is one of its routes, so it gets its upgrades (hot reload) from a server of its own.
const nextUpgrades = createServer();
const app = next({ dev: true, hostname, port, httpServer: nextUpgrades });
const sockets = new WebSocketServer({ noServer: true });

/** Upgrades the browser's request and relays it to the API. */
async function acceptConsole(request, webRequest, socket, head) {
    // A page that is reloaded meanwhile resets its connection, which would otherwise end this process.
    socket.on("error", () => socket.destroy());
    const admission = await admitConsole(webRequest, { askSite: (inner) => fetch(inner), connect });
    if (admission === null) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    if (socket.destroyed) return admission.api?.close();
    sockets.once("headers", (headers) => headers.push(...admission.cookies.map((cookie) => `Set-Cookie: ${cookie}`)));
    sockets.handleUpgrade(request, socket, head, (browser) => relayConsole(browser, admission));
}

/** Opens a WebSocket with request headers. */
function connect(endpoint, headers) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(endpoint.replace(/^http/u, "ws"), { headers });
        socket.once("open", () => resolve(socket));
        socket.once("error", reject);
    });
}

await app.prepare();
const handle = app.getRequestHandler();
const server = createServer((request, response) => handle(request, response));
server.on("upgrade", (request, socket, head) => {
    const webRequest = new Request(`http://${request.headers.host}${request.url}`, { headers: request.headers });
    if (!process.env.CONTROL_PLANE_V2_ORIGIN || !isConsoleUpgrade(webRequest)) return nextUpgrades.emit("upgrade", request, socket, head);
    acceptConsole(request, webRequest, socket, head).catch((error) => {
        console.error("The live console could not be opened", error);
        socket.destroy();
    });
});
server.listen(port, hostname, () => console.log(`Ready on http://${hostname}:${port}`));
