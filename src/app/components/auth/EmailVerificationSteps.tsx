"use client";

import { LoadingButton } from "@/app/components/ui/LoadingButton";
import { navigateFullPage } from "@/app/lib/auth/full-page-navigation";
import { getLoginUrl, getSafeRelativePath } from "@/app/lib/auth/redirect";
import { useTranslations } from "@/app/lib/localization/client";
import { getSupabaseBrowserClient } from "@/app/lib/supabase/client";
import { KeyRound, MailCheck } from "lucide-react";
import Link from "next/link";
import { ReactNode, useActionState, useState } from "react";
import { alertClass, fieldClass, labelClass, primaryButtonClass, textButtonClass } from "./styles";

type BrowserSupabase = ReturnType<typeof getSupabaseBrowserClient>;

/** Starts this browser's session from an emailed proof; resolves to the error to show, or null once signed in. */
type EmailVerifier = (supabase: BrowserSupabase) => Promise<string | null>;

/** Compares email addresses trimmed and case-insensitively; a missing address never matches. */
function sameEmail(verified: string | undefined, shown: string | undefined) {
    const expected = shown?.trim().toLowerCase();
    if (!expected) return false;
    return verified?.trim().toLowerCase() === expected;
}

/** Verifies the link's token_hash, keeping the session only if it is for the account the page showed. */
async function verifyLinkFor(supabase: BrowserSupabase, tokenHash: string, email: string | undefined, wrongAccount: string) {
    const { data, error } = await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash });
    if (error) return error.message;
    if (sameEmail(data.user?.email, email)) return null;
    await supabase.auth.signOut({ scope: "local" });
    return wrongAccount;
}

/**
 * Binds a form to verify in this browser, so Supabase rate limits each user's own IP, not the server's.
 * On success it loads next as a full page; otherwise it shows Supabase's message or the generic error.
 */
function useEmailVerification(verify: EmailVerifier, nextPath?: string) {
    const { t } = useTranslations("login");
    const [error, action, pending] = useActionState(async () => {
        try {
            const failure = await verify(getSupabaseBrowserClient());
            if (failure !== null) return failure || t("error.generic");
        } catch (thrown) {
            console.error("Email sign-in verification failed", thrown);
            return t("error.generic");
        }
        return navigateFullPage(getSafeRelativePath(nextPath ?? null));
    }, "");
    return { action, pending, error };
}

/** Frames a verification step with its icon, localized headings and any error. */
function StepFrame({ icon, eyebrow, heading, description, error, children }: {
    icon: ReactNode;
    eyebrow: string;
    heading: string;
    description: ReactNode;
    error: string;
    children: ReactNode;
}) {
    return (
        <div className="py-4 text-center" aria-live="polite">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold">
                {icon}
            </div>
            <p className="mt-6 font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">{eyebrow}</p>
            <h1 className="mt-3 font-display text-4xl font-semibold text-foreground">{heading}</h1>
            <p className="mx-auto mt-4 max-w-sm text-sm leading-6 text-foreground-muted">{description}</p>
            {error && <p role="alert" className={`${alertClass} text-left`}>{error}</p>}
            {children}
        </div>
    );
}

/** Asks for the emailed code in the browser that requested it, so no link or other browser is needed. */
export function EmailCodeStep({ email, nextPath, onUseDifferentEmail }: {
    email: string;
    nextPath?: string;
    onUseDifferentEmail: () => void;
}) {
    const { t, rich } = useTranslations("login");
    const [code, setCode] = useState("");
    const { action, pending, error } = useEmailVerification(async (supabase) => {
        const { error: rejection } = await supabase.auth.verifyOtp({ type: "email", email, token: code });
        return rejection ? rejection.message : null;
    }, nextPath);

    return (
        <StepFrame
            icon={<MailCheck aria-hidden="true" className="size-6" />}
            eyebrow={t("emailSent.eyebrow")}
            heading={t("emailSent.heading")}
            description={rich("emailSent.description", { email: <strong className="font-medium text-foreground">{email}</strong> })}
            error={error}
        >
            <form action={action} className="mt-6 text-left">
                <label htmlFor="email-code" className={labelClass}>
                    {t("emailSent.codeLabel")}
                </label>
                {/* The OTP length is set in the Supabase dashboard (8 in production), so accept its 6-10 digit range. */}
                <input
                    id="email-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6,10}"
                    maxLength={10}
                    required
                    disabled={pending}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/gu, ""))}
                    className={`${fieldClass} mt-2 px-4 text-center font-mono text-2xl tracking-[0.4em]`}
                />
                <LoadingButton className={primaryButtonClass} pendingText={t("verify.pending")}>
                    {t("emailSent.submitCode")}
                </LoadingButton>
            </form>
            <button type="button" disabled={pending} onClick={onUseDifferentEmail} className={textButtonClass}>
                {t("emailSent.useDifferentEmail")}
            </button>
        </StepFrame>
    );
}

/**
 * Spends the email link's token only on an explicit press, so mail scanners cannot use it up, and names
 * the account it signs into, so a link someone else sent cannot silently sign this browser into theirs.
 */
export function EmailLinkStep({ tokenHash, email, nextPath }: { tokenHash: string; email?: string; nextPath?: string }) {
    const { t, rich } = useTranslations("login");
    const { action, pending, error } = useEmailVerification(
        (supabase) => verifyLinkFor(supabase, tokenHash, email, t("error.wrongAccount")),
        nextPath,
    );
    const loginHref = getLoginUrl(nextPath);

    return (
        <StepFrame
            icon={<KeyRound aria-hidden="true" className="size-6" />}
            eyebrow={t("emailLink.eyebrow")}
            heading={t("emailLink.heading")}
            description={rich("emailLink.description", { email: <strong className="font-medium text-foreground">{email}</strong> })}
            error={error}
        >
            <form action={action}>
                <LoadingButton className={primaryButtonClass} pendingText={t("verify.pending")}>
                    {t("emailLink.submit")}
                </LoadingButton>
            </form>
            <Link
                href={loginHref}
                aria-disabled={pending || undefined}
                className={`${textButtonClass} inline-block aria-disabled:pointer-events-none aria-disabled:opacity-60`}
            >
                {t("emailLink.cancel")}
            </Link>
        </StepFrame>
    );
}
