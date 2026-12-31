import assert from "node:assert/strict";
import test from "node:test";
import { admitConsole, isConsoleUpgrade, relayConsole, type RelaySocket } from "./console-entry";

const ADDRESS = "https://site.example/api/v2/servers/3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10/console";

/** One end of a connection, recording what is sent to it and how it was closed. */
class FakeSocket extends EventTarget {
    readyState = 1;
    sent: unknown[] = [];
    closed: [number, string] | null = null;
    send(data: unknown) { this.sent.push(data); }
    close(code: number, reason: string) { this.closed = [code, reason]; this.leave(code, reason); }
    say(data: string) { this.dispatchEvent(Object.assign(new Event("message"), { data })); }
    leave(code: number, reason = "") { this.readyState = 3; this.dispatchEvent(Object.assign(new Event("close"), { code, reason })); }
}
const asSocket = (socket: FakeSocket) => socket as unknown as RelaySocket;

/** A browser opening the console from a page of `origin`, against an app that answers with `ticket`. */
function visit(origin: string | null, ticket: () => Response) {
    const asked: Request[] = [];
    const connected: unknown[] = [];
    const api = new FakeSocket();
    const request = new Request(ADDRESS, { headers: { upgrade: "websocket", cookie: "sb-session=1", ...(origin && { origin }) } });
    const admission = admitConsole(request, {
        askSite: async (inner) => { asked.push(inner); return ticket(); },
        connect: async (...call) => { connected.push(call); return asSocket(api); },
    });
    return { admission, asked, connected, api };
}

test("only the console's WebSocket is taken from the website, every other request is not", () => {
    const request = (address: string, upgrade?: string) => new Request(address, { headers: upgrade ? { upgrade } : {} });
    assert.equal(isConsoleUpgrade(request(ADDRESS, "websocket")), true);
    assert.equal(isConsoleUpgrade(request(ADDRESS)), false);
    for (const path of ["/", "/api/v2/servers/x/status", "/servers/x/console", "/api/v2/servers/x/console/y"]) {
        assert.equal(isConsoleUpgrade(request(`https://site.example${path}`, "websocket")), false, path);
    }
});

test("another site's page cannot open the console with the visitor's sign-in", async () => {
    for (const origin of ["https://evil.example", "http://site.example", "null", null]) {
        const { admission, asked, connected } = visit(origin, () => Response.json({ endpoint: "https://v2.example/console", token: "secret" }));
        assert.equal(await admission, null, String(origin));
        assert.deepEqual([asked, connected], [[], []]);
    }
});

test("a visitor is relayed to the API both ways, the console token stays on the server, and a refreshed sign-in reaches the browser", async () => {
    const { admission, asked, connected, api } = visit("https://site.example", () => Response.json({ endpoint: "https://v2.example/console", token: "secret" }, { headers: { "set-cookie": "sb-session=2; Path=/" } }));
    const browser = new FakeSocket();
    const admitted = (await admission)!;
    relayConsole(asSocket(browser), admitted);
    api.say("output");
    browser.say("command");
    assert.equal(asked[0].headers.get("cookie"), "sb-session=1");
    assert.deepEqual(connected, [["https://v2.example/console", { "X-BannerlordCoop-Console-Token": "secret" }]]);
    assert.deepEqual([browser.sent, api.sent], [["output"], ["command"]]);
    assert.deepEqual(admitted.cookies, ["sb-session=2; Path=/"]);
    browser.leave(1001);
});

test("either side ending ends the other, with the reason when there is one", async () => {
    // A page that calls close() leaves with 1005, which says nothing.
    for (const [leaving, code, reason, passed] of [["api", 1008, "FORBIDDEN", 1008], ["api", 1006, "", 1011], ["browser", 1005, "", 1011], ["browser", 1001, "", 1001]] as const) {
        const { admission, api } = visit("https://site.example", () => Response.json({ endpoint: "https://v2.example/console", token: "secret" }));
        const browser = new FakeSocket();
        relayConsole(asSocket(browser), (await admission)!);
        const [left, other] = leaving === "api" ? [api, browser] : [browser, api];
        left.leave(code, reason);
        assert.deepEqual(other.closed, [passed, reason]);
    }
});

test("a console ends after an hour, so a page whose visitor signed out meanwhile cannot go on using it", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const { admission, api } = visit("https://site.example", () => Response.json({ endpoint: "https://v2.example/console", token: "secret" }));
    const browser = new FakeSocket();
    relayConsole(asSocket(browser), (await admission)!);
    context.mock.timers.tick(59 * 60_000);
    assert.deepEqual([browser.closed, api.closed], [null, null]);
    context.mock.timers.tick(60_000);
    assert.deepEqual([browser.closed, api.closed], [[1000, ""], [1000, ""]]);
});

test("a refused visitor is told why, and a sign-in refreshed on the way still reaches the browser", async () => {
    const { admission } = visit("https://site.example", () => Response.json({ error_code: "FORBIDDEN" }, { status: 403, headers: { "set-cookie": "sb-session=2; Path=/" } }));
    const browser = new FakeSocket();
    const admitted = (await admission)!;
    relayConsole(asSocket(browser), admitted);
    assert.deepEqual(browser.closed, [1008, "FORBIDDEN"]);
    assert.deepEqual(admitted.cookies, ["sb-session=2; Path=/"]);
});
