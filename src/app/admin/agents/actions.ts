"use server";

import { requireAdminSession } from "@/app/lib/agents/admin-session";
import { createAgentKeyAdmin } from "@/app/lib/agents/agent-access";
import { INVALID_GRANT_MESSAGE, parseAgentGrant } from "@/app/lib/agents/agent-grant-form";
import { agentKeySha256, newAgentKey } from "@/app/lib/agents/agent-key";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { z } from "zod";

/** The create form's outcome: an error, or the new key, which is shown this once. */
export type CreateAgentKeyState = { error?: string; created?: { name: string; key: string } };
export type RevokeAgentKeyState = { error?: string };

/** Issues a scoped, expiring agent key and returns it once; only its hash is stored. */
export async function createAgentKey(_previous: CreateAgentKeyState, form: FormData): Promise<CreateAgentKeyState> {
    const grant = parseAgentGrant(form);
    if (grant === null) return { error: INVALID_GRANT_MESSAGE };
    const key = newAgentKey();
    try {
        await createAgentKeyAdmin(getSupabaseAdminClient()).create(await requireAdminSession(), { ...grant, keySha256: agentKeySha256(key)! });
    } catch (error) {
        console.error("Agent key creation failed", error);
        return { error: "The key was not created. Try again; if it keeps failing, check that you are signed in with Google, Discord or an email code and are not impersonating." };
    }
    revalidatePath("/admin/agents");
    return { created: { name: grant.name, key } };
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
