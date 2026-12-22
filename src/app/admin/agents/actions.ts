"use server";

import { createAgentKeyAdmin, type AdminSession, type NewAgent } from "@/app/lib/agents/agent-access";
import { agentKeySha256, newAgentKey } from "@/app/lib/agents/agent-key";
import { AGENT_SCOPES, MAX_AGENT_KEY_DAYS, MAX_AGENT_NAME_LENGTH, MAX_AGENT_SPEND_USD } from "@/app/lib/agents/agent-scopes";
import { requireImpersonationActor } from "@/app/lib/auth/impersonation";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MICROCENTS_PER_USD } from "../../../../supabase/functions/_shared/vps-manager-money";

const newAgentForm = z.object({
    name: z.string().trim().min(1).max(MAX_AGENT_NAME_LENGTH),
    scopes: z.array(z.enum(AGENT_SCOPES)).min(1),
    expiresInDays: z.coerce.number().int().min(1).max(MAX_AGENT_KEY_DAYS),
    spendLimitUsd: z.coerce.number().int().min(0).max(MAX_AGENT_SPEND_USD),
}).refine(({ scopes, spendLimitUsd }) => {
    const canOrder = scopes.includes("vps.order");
    const hasLimit = spendLimitUsd > 0;
    return canOrder === hasLimit;
});

/** The create form's outcome: an error, or the new key, which is shown this once. */
export type CreateAgentKeyState = { error?: string; created?: { name: string; key: string } };
export type RevokeAgentKeyState = { error?: string };

/** The signed-in administrator's own session; SQL refuses it again when impersonated or signed in with a password. */
async function requireAdminSession(): Promise<AdminSession> {
    const { user, sessionId } = await requireImpersonationActor(await getSupabaseServerClient());
    return { userId: user.id, sessionId };
}

/** Issues a scoped, expiring agent key and returns it once; only its hash is stored. */
export async function createAgentKey(_previous: CreateAgentKeyState, form: FormData): Promise<CreateAgentKeyState> {
    const parsed = newAgentForm.safeParse({
        name: form.get("name"), scopes: form.getAll("scopes"), expiresInDays: form.get("expiresInDays"), spendLimitUsd: form.get("spendLimitUsd") ?? 0,
    });
    if (!parsed.success) return { error: "Check the name, scopes, expiry and spend limit. A key that orders needs a spend limit; one that only reads has none." };
    const key = newAgentKey();
    const { name, scopes, expiresInDays, spendLimitUsd } = parsed.data;
    try {
        const agent: NewAgent = { name, scopes, expiresInDays, keySha256: agentKeySha256(key)!, spendLimitMicrocents: spendLimitUsd * MICROCENTS_PER_USD };
        await createAgentKeyAdmin(getSupabaseAdminClient()).create(await requireAdminSession(), agent);
    } catch (error) {
        console.error("Agent key creation failed", error);
        return { error: "The key was not created. Try again; if it keeps failing, check that you are signed in with Google, Discord or an email code and are not impersonating." };
    }
    revalidatePath("/admin/agents");
    return { created: { name, key } };
}

/** Revokes an agent key from its next request on. */
export async function revokeAgentKey(_previous: RevokeAgentKeyState, form: FormData): Promise<RevokeAgentKeyState> {
    const agentId = z.uuid().safeParse(form.get("agentId"));
    if (!agentId.success) return { error: "Unknown agent key." };
    try {
        await createAgentKeyAdmin(getSupabaseAdminClient()).revoke(await requireAdminSession(), agentId.data);
    } catch (error) {
        console.error("Agent key revocation failed", error);
        return { error: "The key was not revoked. Sign in again and retry." };
    }
    revalidatePath("/admin/agents");
    return {};
}
