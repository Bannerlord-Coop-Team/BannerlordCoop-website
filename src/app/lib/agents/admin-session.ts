import { requireImpersonationActor } from "@/app/lib/auth/impersonation";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import type { AdminSession } from "./agent-access";

/** What to tell an administrator whose change was refused, in terms of the sessions SQL accepts. */
export const ADMIN_SESSION_HINT = "Try again; if it keeps failing, check that you are signed in with Google, Discord or an email code and are not impersonating.";

/** The signed-in administrator's own session; SQL refuses it again when impersonated or signed in with a password. */
export async function requireAdminSession(): Promise<AdminSession> {
    const { user, sessionId } = await requireImpersonationActor(await getSupabaseServerClient());
    return { userId: user.id, sessionId };
}
