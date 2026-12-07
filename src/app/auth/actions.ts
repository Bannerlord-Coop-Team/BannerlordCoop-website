"use server";

import { createSupabaseServerClient, getSupabaseServerClient } from "@/app/lib/supabase/server";
import type { VerifyOtpParams } from "@supabase/supabase-js";
import { redirect, unstable_rethrow } from "next/navigation";
import { cookies } from "next/headers";
import { IMPERSONATION_COOKIE } from "@/app/lib/auth/impersonation-cookie";
import { stopImpersonation } from "@/app/admin/impersonation-actions";
import { getSafeRelativePath } from "@/app/lib/auth/redirect";

/** The last email verification failure: Supabase's message, "" for an unknown failure, null for none. */
export type EmailSignInState = { error: string | null };

/** Reads a submitted text field trimmed, or "" when it is missing or a file. */
function formText(form: FormData, name: string) {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
}

/** Chooses the email link's token_hash when submitted, otherwise the typed code for the email address. */
function emailProof(form: FormData): VerifyOtpParams {
    const tokenHash = formText(form, "token_hash");
    if (tokenHash) return { type: "email", token_hash: tokenHash };
    return { type: "email", email: formText(form, "email"), token: formText(form, "code") };
}

/** Starts this browser's session from the emailed code or the email link's token_hash, then opens next. */
export async function verifyEmailSignIn(_previous: EmailSignInState, form: FormData): Promise<EmailSignInState> {
    try {
        const supabase = await getSupabaseServerClient();
        const { error } = await supabase.auth.verifyOtp(emailProof(form));
        if (error) return { error: error.message };
    } catch (error) {
        unstable_rethrow(error);
        console.error("Email sign-in verification failed", error);
        return { error: "" };
    }
    redirect(getSafeRelativePath(formText(form, "next") || null));
}

export async function signOut() {
    if ((await cookies()).has(IMPERSONATION_COOKIE)) return stopImpersonation();
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    redirect("/");
}
