import "server-only";
import { callV2, v2Endpoint, type V2Caller } from "./api";
import type { ConsoleTicket } from "./console-entry";

/** Mints a console token for the caller; only the console entry may be given the reply, never a browser. */
export async function issueConsoleTicket(caller: V2Caller): Promise<Response> {
    const minted = await callV2(caller, "console/token", { method: "POST" });
    if (!minted.ok) return minted;
    const { token } = await minted.json() as { token: string };
    return Response.json({ endpoint: v2Endpoint(caller.serverGuid, "console"), token } satisfies ConsoleTicket, { headers: { "cache-control": "no-store" } });
}
