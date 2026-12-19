import "server-only";
import { callV2, v2Endpoint, v2Error, type V2Caller } from "./api";
import type { V2ConsoleStatus } from "./contract";

const TOKEN_HEADER = "X-BannerlordCoop-Console-Token";
/** Output waiting for one slow browser; past this the stream ends and the browser reconnects (the API's own limit per viewer). */
const MAXIMUM_BUFFERED_BYTES = 50 * 1024;
/** Keeps proxies from closing a quiet stream. */
const HEARTBEAT_MILLISECONDS = 25_000;
const MAXIMUM_COMMAND_CHARACTERS = 4_096;
const ATTACH_TIMEOUT_MILLISECONDS = 10_000;
/** The API reports only refused commands, so silence for this long after sending means accepted. */
const REFUSAL_WINDOW_MILLISECONDS = 1_500;

type ConsoleHandlers = { onStatus: (status: V2ConsoleStatus, socket: WebSocket) => void; onOutput: (output: ArrayBuffer) => void; onClose: () => void };
type WorkersSocket = WebSocket & { accept: () => void };

/** Mints a console token, which stays on this server, and opens the console socket with it; returns the API's refusal instead if there is one. */
async function openConsole(caller: V2Caller, handlers: ConsoleHandlers): Promise<WebSocket | Response> {
    const minted = await callV2(caller, "console/token", { method: "POST" });
    if (!minted.ok) return minted;
    const { token } = await minted.json() as { token: string };
    const socket = await connect(v2Endpoint(caller.serverGuid, "console"), token).catch(() => null);
    if (socket === null) return v2Error(502, "UNAVAILABLE");
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (typeof data === "string") handlers.onStatus((JSON.parse(data) as { status: V2ConsoleStatus }).status, socket);
        else handlers.onOutput(data);
    });
    socket.addEventListener("close", handlers.onClose);
    socket.addEventListener("error", handlers.onClose);
    // Workers deliver nothing until the socket is accepted, so no early message is lost.
    if ("accept" in socket) (socket as WorkersSocket).accept();
    return socket;
}

/** Opens a WebSocket that carries the token header: Cloudflare Workers do that with fetch, Node (`next dev`) with a constructor option. */
async function connect(endpoint: string, token: string): Promise<WebSocket | null> {
    const headers = { [TOKEN_HEADER]: token };
    if (!("WebSocketPair" in globalThis)) {
        const NodeWebSocket = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket;
        return new NodeWebSocket(endpoint.replace(/^http/u, "ws"), { headers });
    }
    const response = await fetch(endpoint, { headers: { ...headers, Upgrade: "websocket" }, cache: "no-store" });
    return (response as Response & { webSocket?: WebSocket | null }).webSocket ?? null;
}

/** Relays the live console as one JSON object per line, `{status}` or `{output}`, until either side leaves. */
export async function streamConsole(caller: V2Caller, signal: AbortSignal): Promise<Response> {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let stream: ReadableStreamDefaultController<Uint8Array>;
    let socket: WebSocket | null = null;
    let finished = false;
    // Ends both sides once; the browser then asks for a new stream, whose token mint tells it why this one ended.
    const finish = () => {
        if (finished) return;
        finished = true;
        clearInterval(heartbeat);
        socket?.close();
        try { stream.close(); } catch { /* The browser already left. */ }
    };
    const send = (line: string) => {
        if (finished) return;
        if ((stream.desiredSize ?? 0) <= 0) finish();
        else stream.enqueue(encoder.encode(`${line}\n`));
    };
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; }, cancel: finish },
        new ByteLengthQueuingStrategy({ highWaterMark: MAXIMUM_BUFFERED_BYTES }));
    const heartbeat = setInterval(() => send(""), HEARTBEAT_MILLISECONDS);
    signal.addEventListener("abort", finish, { once: true });

    const opened = await openConsole(caller, {
        onStatus: (status) => send(JSON.stringify({ status })),
        onOutput: (output) => send(JSON.stringify({ output: decoder.decode(output, { stream: true }) })),
        onClose: finish,
    });
    if (opened instanceof Response) {
        finish();
        return opened;
    }
    socket = opened;
    if (finished) socket.close();
    return new Response(body, {
        headers: { "cache-control": "private, no-store, no-transform", "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" },
    });
}

/** Sends one single-line command over its own short console session, because a Worker cannot reach the socket another request holds. */
export async function sendConsoleCommand(caller: V2Caller, command: string): Promise<Response> {
    if (!command || command.length > MAXIMUM_COMMAND_CHARACTERS || /[\r\n]/u.test(command)) return v2Error(400, "INVALID_REQUEST");
    let settle: (accepted: boolean) => void = () => {};
    const accepted = new Promise<boolean>((resolve) => { settle = resolve; });
    let sent = false;
    let timer = setTimeout(() => settle(false), ATTACH_TIMEOUT_MILLISECONDS);
    const opened = await openConsole(caller, {
        onStatus(status, commandSocket) {
            if (status === "ATTACHED" && !sent) {
                sent = true;
                commandSocket.send(command);
                clearTimeout(timer);
                timer = setTimeout(() => settle(true), REFUSAL_WINDOW_MILLISECONDS);
                return;
            }
            // Once sent, a command such as `stop` may itself detach the console; only an explicit refusal then counts.
            if (!sent || status === "STDIN_REJECTED" || status === "STDIN_NOT_DELIVERED") settle(false);
        },
        onOutput() {},
        onClose: () => settle(false),
    });
    if (opened instanceof Response) {
        clearTimeout(timer);
        return opened;
    }
    const ok = await accepted;
    clearTimeout(timer);
    opened.close();
    return ok ? new Response(null, { status: 204 }) : v2Error(409, "COMMAND_REJECTED");
}
