"use client";

import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { ClaimFormState } from "@/app/lib/nightly/flows";
import { USER_CODE_FIELD } from "@/app/lib/nightly/form-fields";
import type { V2ActivateState, V2DeclineState } from "@/app/lib/nightly/v2-flows";
import { useActionState } from "react";
import { LinkMembershipHelp } from "./NightlyNotes";
import { NightlyErrorText } from "./NightlySupport";
import { SponsorClaimForm } from "./SponsorClaimForm";
import { alertClass, finePrintClass, headingClass, ledeClass, primaryButtonClass, textButtonClass } from "./styles";

export type V2ApproveAction = (state: V2ActivateState, form: FormData) => Promise<V2ActivateState>;
export type V2ClaimAction = (deviceId: string, state: ClaimFormState, form: FormData) => Promise<ClaimFormState>;
export type V2DeclineAction = (deviceId: string, state: V2DeclineState, form: FormData) => Promise<V2DeclineState>;

const V2_SPONSOR_HELP = "Your friend needs a Patreon, Boosty or Afdian membership (or a supporter role) and an open seat. Access is checked again on every install and update.";

/**
 * Asks the signed-in account to approve the installer code it was sent here with, then shows the sponsor step when the
 * account has no funding source. Approval is an explicit click so a link alone can never approve someone's installer.
 */
export function V2Activation({ userCode, approve, claim, decline }: {
    userCode: string;
    approve: V2ApproveAction;
    claim: V2ClaimAction;
    decline: V2DeclineAction;
}) {
    const [state, formAction] = useActionState(approve, { kind: "confirm", error: null });
    if (state.kind === "needs-sponsor") {
        return <V2SponsorStep deviceId={state.deviceId} previousSponsorRevoked={state.previousSponsorRevoked} claim={claim} decline={decline} />;
    }
    return (
        <>
            <h1 className={headingClass}>Approve this <span className="text-crimson">installer?</span></h1>
            <p className={ledeClass}>Approve only if this code matches the one shown in your installer window.</p>
            <p className="mt-6 font-mono text-3xl font-semibold tracking-[0.12em] text-foreground">{userCode}</p>
            <form action={formAction} className="mt-8">
                <input type="hidden" name={USER_CODE_FIELD} value={userCode} />
                <LoadingButton className={primaryButtonClass} pendingText="Approving…">
                    Approve installer <span aria-hidden="true">&rarr;</span>
                </LoadingButton>
            </form>
            {state.error !== null && <p role="alert" className={alertClass}><NightlyErrorText message={state.error} /></p>}
            <p className={finePrintClass}>Access follows the memberships linked to your website account.</p>
        </>
    );
}

/** The `needs-sponsor` step: claim a friend's seat, or decline so the installer stops and explains what to link. */
function V2SponsorStep({ deviceId, previousSponsorRevoked, claim, decline }: {
    deviceId: string;
    previousSponsorRevoked: boolean;
    claim: V2ClaimAction;
    decline: V2DeclineAction;
}) {
    return (
        <>
            <h1 className={headingClass}>One more step to <span className="text-crimson">ride.</span></h1>
            <p className={ledeClass}>This account has no linked Patreon, Boosty or Afdian membership that includes nightly builds.</p>
            {previousSponsorRevoked && (
                <p role="status" className="mt-6 max-w-2xl border-l-2 border-gold bg-gold/[0.06] px-4 py-3 text-sm leading-6 text-foreground-muted">
                    The friend who sponsored this account no longer has a membership. Enter a new sponsor code below.
                </p>
            )}
            <div className="mb-5 mt-8 flex items-center gap-4 font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold after:h-px after:flex-1 after:bg-gold/25">
                Have a sponsor?
            </div>
            <SponsorClaimForm action={claim.bind(null, deviceId)} help={V2_SPONSOR_HELP} />
            <V2DeclineForm action={decline.bind(null, deviceId)} />
            <LinkMembershipHelp>
                Supporting on Patreon, Boosty or Afdian? Link that membership on your account page, then run the installer again.
            </LinkMembershipHelp>
        </>
    );
}

/** The "I don't have a sponsor" action, which tells the installer to stop. */
function V2DeclineForm({ action }: { action: (state: V2DeclineState, form: FormData) => Promise<V2DeclineState> }) {
    const [state, formAction] = useActionState(action, { error: null });
    return (
        <form action={formAction} className="mt-6">
            <LoadingButton className={textButtonClass} pendingText="Declining…">I don&rsquo;t have a sponsor</LoadingButton>
            {state.error !== null && <p role="alert" className={alertClass}><NightlyErrorText message={state.error} /></p>}
        </form>
    );
}
