"use client";

import { verifyEmailSignIn } from "@/app/auth/actions";
import { LoadingButton } from "@/app/components/ui/LoadingButton";
import { CODE_FIELD, EMAIL_FIELD, NEXT_FIELD, TOKEN_HASH_FIELD } from "@/app/lib/auth/email-sign-in-fields";
import { getLoginUrl } from "@/app/lib/auth/redirect";
import { useTranslations } from "@/app/lib/localization/client";
import { KeyRound, MailCheck } from "lucide-react";
import Link from "next/link";
import { ReactNode, useActionState, useState } from "react";
import { alertClass, fieldClass, labelClass, primaryButtonClass, textButtonClass } from "./styles";

/** Localizes the action's failure: nothing before one, Supabase's message, or the generic text for "". */
function errorMessage(error: string | null, generic: string) {
    if (error === null) return "";
    return error || generic;
}

/** Binds a form to the verification action; on success the action redirects, so only failures return. */
function useEmailVerification() {
    const { t } = useTranslations("login");
    const [state, action, pending] = useActionState(verifyEmailSignIn, { error: null });
    return { action, pending, error: errorMessage(state.error, t("error.generic")) };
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
    const { action, pending, error } = useEmailVerification();
    const [code, setCode] = useState("");

    return (
        <StepFrame
            icon={<MailCheck aria-hidden="true" className="size-6" />}
            eyebrow={t("emailSent.eyebrow")}
            heading={t("emailSent.heading")}
            description={rich("emailSent.description", { email: <strong className="font-medium text-foreground">{email}</strong> })}
            error={error}
        >
            <form action={action} className="mt-6 text-left">
                <input type="hidden" name={EMAIL_FIELD} value={email} />
                <input type="hidden" name={NEXT_FIELD} value={nextPath ?? ""} />
                <label htmlFor="email-code" className={labelClass}>
                    {t("emailSent.codeLabel")}
                </label>
                {/* The OTP length is set in the Supabase dashboard (8 in production), so accept its 6-10 digit range. */}
                <input
                    id="email-code"
                    name={CODE_FIELD}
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

/** Spends the email link's token only on an explicit press, so mail scanners that open links cannot use it up. */
export function EmailLinkStep({ tokenHash, nextPath }: { tokenHash: string; nextPath?: string }) {
    const { t } = useTranslations("login");
    const { action, pending, error } = useEmailVerification();
    const loginHref = getLoginUrl(nextPath);

    return (
        <StepFrame
            icon={<KeyRound aria-hidden="true" className="size-6" />}
            eyebrow={t("emailLink.eyebrow")}
            heading={t("emailLink.heading")}
            description={t("emailLink.description")}
            error={error}
        >
            <form action={action}>
                <input type="hidden" name={TOKEN_HASH_FIELD} value={tokenHash} />
                <input type="hidden" name={NEXT_FIELD} value={nextPath ?? ""} />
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
