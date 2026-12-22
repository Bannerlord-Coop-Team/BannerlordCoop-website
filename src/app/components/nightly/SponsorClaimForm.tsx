"use client";

import { NightlyErrorText } from "./NightlySupport";
import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { ClaimFormState } from "@/app/lib/nightly/action-result";
import { SPONSOR_CODE_FIELD } from "@/app/lib/nightly/form-fields";
import { useActionState, type ReactNode } from "react";
import { MAXIMUM_SPONSOR_CODE_LENGTH } from "../../../../supabase/functions/_shared/nightly/formats";
import { alertClass, primaryButtonClass } from "./styles";

/** The ruled "Have a sponsor?" label above the form. */
const dividerLabelClass = "mb-5 mt-8 flex items-center gap-4 font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold after:h-px after:flex-1 after:bg-gold/25";

export type ClaimFormAction = (state: ClaimFormState, form: FormData) => Promise<ClaimFormState>;

/** Collects a friend's sponsor code and submits it through the injected server action; `help` says who can sponsor. */
export function SponsorClaimForm({ action, help }: { action: ClaimFormAction; help: ReactNode }) {
    const [state, formAction] = useActionState(action, { error: null });
    return (
        <>
            <div className={dividerLabelClass}>Have a sponsor?</div>
            <form action={formAction} className="mt-2">
                <label htmlFor="sponsor-code" className="mb-2 block font-label text-sm font-semibold text-foreground">
                    Enter your friend&rsquo;s sponsor code
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                    <input
                        id="sponsor-code"
                        name={SPONSOR_CODE_FIELD}
                        required
                        maxLength={MAXIMUM_SPONSOR_CODE_LENGTH}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="XXXX-XXXX-XXXX"
                        aria-describedby="sponsor-help"
                        aria-invalid={state.error !== null || undefined}
                        className="h-12 min-w-0 flex-1 rounded-sm border border-white/20 bg-background/70 px-4 font-mono text-base uppercase tracking-[0.08em] text-foreground placeholder:text-foreground-dim hover:border-gold/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                    />
                    <LoadingButton className={primaryButtonClass} pendingText="Claiming…">
                        Claim a seat <span aria-hidden="true">&rarr;</span>
                    </LoadingButton>
                </div>
                {state.error !== null && <p role="alert" className={alertClass}><NightlyErrorText message={state.error} /></p>}
                <p id="sponsor-help" className="mt-3 text-xs leading-5 text-foreground-dim">{help}</p>
            </form>
        </>
    );
}
