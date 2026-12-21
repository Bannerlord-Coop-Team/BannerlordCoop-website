import { callV2, readV2Caller, v2Error, type V2Caller } from "@/app/lib/control-plane-v2/api";
import { type V2Manager, type V2ServerView } from "@/app/lib/control-plane-v2/contract";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** What Postgres answers when the row is already there. */
const UNIQUE_VIOLATION = "23505";

type Context = { params: Promise<{ serverGuid: string }> };
type Owner = V2Caller & { userId: string };

/** The managers of a server, for its owner. */
export async function GET(request: Request, context: Context): Promise<Response> {
    const owner = await readOwner(request, context);
    if (owner instanceof Response) return owner;
    const { data, error } = await getSupabaseAdminClient().rpc("list_server_managers", { p_server_guid: owner.serverGuid });
    if (error) return failed(error);
    return Response.json(data satisfies V2Manager[], { headers: { "cache-control": "no-store" } });
}

/** Gives the account with an email access to the server. Only an owner gets as far as learning whether there is one. */
export async function POST(request: Request, context: Context): Promise<Response> {
    const owner = await readOwner(request, context);
    if (owner instanceof Response) return owner;
    const { email } = await readBody(request);
    if (typeof email !== "string" || !email.includes("@")) return v2Error(400, "INVALID_REQUEST");

    const database = getSupabaseAdminClient();
    const { data: accountId, error } = await database.rpc("find_manager_account", { p_owner_user_id: owner.userId, p_email: email });
    if (error?.message === "too_many_tries") return v2Error(429, "TOO_MANY_LOOKUPS");
    if (error) return failed(error);
    if (accountId === null) return v2Error(404, "ACCOUNT_NOT_FOUND");
    if (accountId === owner.userId) return v2Error(409, "OWN_ACCOUNT");
    const refusal = await verify(owner, "manager.grant", accountId);
    if (refusal) return refusal;

    const { error: refused } = await database.from("manager_permissions").insert({ manager_user_id: accountId, server_guid: owner.serverGuid, granted_by_user_id: owner.userId });
    if (refused?.code === UNIQUE_VIOLATION) return v2Error(409, "ALREADY_MANAGER");
    return refused ? failed(refused) : new Response(null, { status: 201 });
}

/** Takes a manager's access away; the database then tells the API to close what they have open. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
    const { serverGuid } = await context.params;
    const caller = await readV2Caller(request, serverGuid);
    if (caller instanceof Response) return caller;
    const { manager_user_id: managerId } = await readBody(request);
    if (typeof managerId !== "string") return v2Error(400, "INVALID_REQUEST");
    const refusal = await verify(caller, "manager.revoke", managerId);
    if (refusal) return refusal;

    const { error } = await getSupabaseAdminClient().from("manager_permissions").delete().match({ manager_user_id: managerId, server_guid: caller.serverGuid });
    return error ? failed(error) : new Response(null, { status: 204 });
}

/** The caller if the API says that they own the server, or the refusal to send. */
async function readOwner(request: Request, context: Context): Promise<Owner | Response> {
    const { serverGuid } = await context.params;
    const caller = await readV2Caller(request, serverGuid);
    if (caller instanceof Response) return caller;
    const reply = await callV2(caller, "");
    if (!reply.ok) return reply;
    const server: V2ServerView = await reply.json();
    // The API has just accepted this token, so who it names is the caller.
    const { sub } = JSON.parse(Buffer.from(caller.accessToken.split(".")[1], "base64url").toString());
    return server.user_id === sub ? { ...caller, userId: sub } : v2Error(403, "OWNER_ONLY");
}

/** Has the API check and audit that the caller may make this change; returns its refusal, if any. */
async function verify(caller: V2Caller, action: "manager.grant" | "manager.revoke", managerId: string): Promise<Response | null> {
    const reply = await callV2(caller, "managers/verify", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, manager_user_id: managerId }),
    });
    if (reply.ok) return null;
    return reply.status === 403 ? v2Error(403, "OWNER_ONLY") : reply;
}

/** The fields of a JSON body; none when it is something else. */
async function readBody(request: Request): Promise<Record<string, unknown>> {
    return Object(await request.json().catch(() => null));
}

/** Logs a failed database call, and answers without its details. */
function failed(error: { message: string }): Response {
    console.error("Server managers: the database refused", error.message);
    return v2Error(500, "INTERNAL");
}
