"use server";

import { requireAdminSession } from "@/app/lib/agents/admin-session";
import { createAgentKeyAdmin } from "@/app/lib/agents/agent-access";
import { INVALID_GRANT_MESSAGE, parseAgentGrant } from "@/app/lib/agents/agent-grant-form";
import { agentKeySha256, newAgentKey } from "@/app/lib/agents/agent-key";
import { authorizationAnswer, parseAuthorizationRequest } from "@/app/lib/agents/oauth/authorization-request";
import { servedOrigin } from "@/app/lib/auth/same-origin";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export type AnswerConnectionState = { error?: string };

/** Sends the administrator's decision to the client: a single-use code for what they allow, or a refusal. */
export async function answerConnection(_previous: AnswerConnectionState, form: FormData): Promise<AnswerConnectionState> {
    const admin = await requireAdminSession().catch((error: unknown) => console.error("Agent connection had no administrator session", error));
    if (!admin) return { error: "Your administrator session ended. Sign in again and restart the connection." };
    const origin = servedOrigin(await headers());
    // The form carries the request back through the browser, so it is checked again from the start.
    const parsed = await parseAuthorizationRequest(new URLSearchParams(String(form.get("query"))), origin);
    if (parsed.kind === "invalid") return { error: parsed.message };
    if (parsed.kind === "refused") redirect(parsed.redirectTo);
    if (form.get("decision") !== "approve") redirect(authorizationAnswer(parsed.request, origin, { error: "access_denied" }));

    const grant = parseAgentGrant(form);
    if (grant === null) return { error: INVALID_GRANT_MESSAGE };
    const code = newAgentKey();
    const { client, redirectUri, codeChallenge } = parsed.request;
    try {
        await createAgentKeyAdmin(getSupabaseAdminClient()).connect(admin, grant, { clientId: client.id, redirectUri, codeChallenge, codeSha256: agentKeySha256(code)! });
    } catch (error) {
        console.error("Agent connection failed", error);
        return { error: "The agent was not connected. Try again; if it keeps failing, check that you are signed in with Google, Discord or an email code and are not impersonating." };
    }
    redirect(authorizationAnswer(parsed.request, origin, { code }));
}
