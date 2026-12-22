import { requireImpersonationActor } from "@/app/lib/auth/impersonation";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import type { AdminSession } from "./agent-access";

/** The signed-in administrator's own session; SQL refuses it again when impersonated or signed in with a password. */
export async function requireAdminSession(): Promise<AdminSession> {
    const { user, sessionId } = await requireImpersonationActor(await getSupabaseServerClient());
    return { userId: user.id, sessionId };
}
