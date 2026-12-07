"use client";

import { verifyEmailSignIn } from "@/app/auth/actions";
import { useTranslations } from "@/app/lib/localization/client";
import { KeyRound, LoaderCircle, MailCheck } from "lucide-react";
import { ReactNode, useActionState, useState } from "react";

const secondaryButtonClass = "mt-6 font-label text-xs font-semibold uppercase tracking-[0.16em] text-gold underline decoration-gold/40 underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold";
const primaryButtonClass = "mt-4 inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-sm border border-crimson bg-crimson px-5 font-label text-sm font-semibold uppercase tracking-[0.14em] text-white transition-colors duration-200 hover:border-crimson-hover hover:bg-crimson-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-60";

/** Binds a form to the verification action; on success the action redirects, so only failures return. */
function useEmailVerification() {
    const { t } = useTranslations("login");
    const [state, action, pending] = useActionState(verifyEmailSignIn, { error: null });
    const error = state.error === null ? "" : state.error || t("error.generic");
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
            {error && (
                <p role="alert" className="mt-6 border-l-2 border-crimson bg-crimson/10 px-3 py-2 text-left text-sm leading-5 text-red-200">
                    {error}
                </p>
            )}
            {children}
        </div>
    );
}

/** Shows the pending spinner and label, or the idle label, on a verification submit button. */
function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
    const { t } = useTranslations("login");
    return (
        <button type="submit" disabled={pending} className={primaryButtonClass}>
            {pending && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {pending ? t("emailSent.verifying") : label}
        </button>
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
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="next" value={nextPath ?? ""} />
                <label htmlFor="email-code" className="font-label text-xs font-semibold uppercase tracking-[0.16em] text-foreground-muted">
                    {t("emailSent.codeLabel")}
                </label>
                <input
                    id="email-code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6,10}"
                    maxLength={10}
                    required
                    disabled={pending}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/gu, ""))}
                    className="mt-2 min-h-13 w-full rounded-sm border border-white/15 bg-background/65 px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] text-foreground outline-none transition-colors hover:border-white/25 focus:border-gold/65 focus:ring-1 focus:ring-gold/30 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <SubmitButton pending={pending} label={t("emailSent.submitCode")} />
            </form>
            <button type="button" disabled={pending} onClick={onUseDifferentEmail} className={secondaryButtonClass}>
                {t("emailSent.useDifferentEmail")}
            </button>
        </StepFrame>
    );
}

/** Spends the email link's token only on an explicit press, so mail scanners that open links cannot use it up. */
export function EmailLinkStep({ tokenHash, nextPath, onCancel }: {
    tokenHash: string;
    nextPath?: string;
    onCancel: () => void;
}) {
    const { t } = useTranslations("login");
    const { action, pending, error } = useEmailVerification();

    return (
        <StepFrame
            icon={<KeyRound aria-hidden="true" className="size-6" />}
            eyebrow={t("emailLink.eyebrow")}
            heading={t("emailLink.heading")}
            description={t("emailLink.description")}
            error={error}
        >
            <form action={action}>
                <input type="hidden" name="token_hash" value={tokenHash} />
                <input type="hidden" name="next" value={nextPath ?? ""} />
                <SubmitButton pending={pending} label={t("emailLink.submit")} />
            </form>
            <button type="button" disabled={pending} onClick={onCancel} className={secondaryButtonClass}>
                {t("emailLink.cancel")}
            </button>
        </StepFrame>
    );
}
