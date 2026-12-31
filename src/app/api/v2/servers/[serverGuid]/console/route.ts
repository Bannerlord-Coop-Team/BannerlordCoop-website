import { callV2, readV2Caller, v2Endpoint, v2Error } from "@/app/lib/control-plane-v2/api";
import { isFromEntry, type ConsoleTicket } from "@/app/lib/control-plane-v2/console-entry";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ serverGuid: string }> };

/** Mints a console token for the signed-in user and gives it to the console entry, never to a browser. */
export async function GET(request: Request, context: Context): Promise<Response> {
    if (!isFromEntry(request)) return v2Error(404, "NOT_FOUND");
    const caller = await readV2Caller(request, (await context.params).serverGuid);
    if (caller instanceof Response) return caller;
    const minted = await callV2(caller, "console/token", { method: "POST" });
    if (!minted.ok) return minted;
    const { token } = await minted.json() as { token: string };
    return Response.json({ endpoint: v2Endpoint(caller.serverGuid, "console"), token } satisfies ConsoleTicket, { headers: { "cache-control": "no-store" } });
}
