"use server";

import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { redirect, unstable_rethrow } from "next/navigation";
import { cookies } from "next/headers";
import { IMPERSONATION_COOKIE } from "@/app/lib/auth/impersonation-cookie";
import { stopImpersonation } from "@/app/admin/impersonation-actions";
import { getSafeDestination } from "@/app/lib/auth/redirect";
import { getSupabaseServerClient } from "@/app/lib/supabase/server";

/** The last email verification failure: Supabase's message, "" for an unknown failure, null for none. */
export type EmailSignInState = { error: string | null };

/** Starts this browser's session from the emailed code or the email link's token_hash, then opens next. */
export async function verifyEmailSignIn(_previous: EmailSignInState, form: FormData): Promise<EmailSignInState> {
    const field = (name: string) => { const value = form.get(name); return typeof value === "string" ? value.trim() : ""; };
    try {
        const supabase = await getSupabaseServerClient();
        const tokenHash = field("token_hash");
        const { error } = tokenHash
            ? await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash })
            : await supabase.auth.verifyOtp({ type: "email", email: field("email"), token: field("code") });
        if (error) return { error: error.message };
    } catch (error) {
        unstable_rethrow(error);
        return { error: "" };
    }
    // The origin only validates the path; the redirect stays relative to this site.
    const destination = getSafeDestination(field("next") || null, "https://bannerlordcoop.com");
    redirect(`${destination.pathname}${destination.search}${destination.hash}`);
}

export async function signOut() {
    if ((await cookies()).has(IMPERSONATION_COOKIE)) return stopImpersonation();
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    redirect("/");
}
