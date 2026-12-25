"use client";

import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { ClaimFormState } from "@/app/lib/nightly/flows";
import Link from "next/link";
import { useActionState, type ReactNode } from "react";
import { HelpPanel } from "./NightlyNotes";
import { NightlyErrorText } from "./NightlySupport";
import { SponsorClaimForm } from "./SponsorClaimForm";
import { alertClass, headingClass, ledeClass, primaryButtonClass, secondaryButtonClass, textButtonClass } from "./styles";

/** The approval panel's state: the prompt with any error, or the sponsor step for an account without funding. */
export type V2ActivateState =
    | { kind: "confirm"; error: string | null }
    | { kind: "needs-sponsor"; deviceId: string; previousSponsorRevoked: boolean };
export type V2DeclineState = { error: string | null };

type V2ApproveAction = (userCode: string) => Promise<V2ActivateState>;
type V2ClaimAction = (deviceId: string, state: ClaimFormState, form: FormData) => Promise<ClaimFormState>;
type V2DeclineAction = (deviceId: string) => Promise<V2DeclineState>;

/** Asks the signed-in account to approve an installer code. It takes a click, so a link alone can't approve someone's installer. */
export function V2Activation({ userCode, approve, claim, decline }: {
    userCode: string;
    approve: V2ApproveAction;
    claim: V2ClaimAction;
    decline: V2DeclineAction;
}) {
    const [state, formAction] = useActionState<V2ActivateState>(approve.bind(null, userCode), { kind: "confirm", error: null });
    if (state.kind === "needs-sponsor") {
        return <V2SponsorStep deviceId={state.deviceId} previousSponsorRevoked={state.previousSponsorRevoked} claim={claim} decline={decline} retry={formAction} />;
    }
    return (
        <>
            <h1 className={headingClass}>Approve this <span className="text-crimson">installer?</span></h1>
            <p className={ledeClass}>Approve only if this code matches the one shown in your installer window.</p>
            <p className="mt-6 font-mono text-3xl font-semibold tracking-[0.12em] text-foreground">{userCode}</p>
            <form action={formAction} className="mt-8">
                <LoadingButton className={primaryButtonClass} pendingText="Approving…">
                    Approve installer <span aria-hidden="true">&rarr;</span>
                </LoadingButton>
            </form>
            {state.error !== null && <p role="alert" className={alertClass}><NightlyErrorText message={state.error} /></p>}
        </>
    );
}

/** The sponsor step: claim a friend's seat, or decline so the installer stops. */
function V2SponsorStep({ deviceId, previousSponsorRevoked, claim, decline, retry }: {
    deviceId: string;
    previousSponsorRevoked: boolean;
    claim: V2ClaimAction;
    decline: V2DeclineAction;
    retry: () => void;
}) {
    const [declined, declineAction] = useActionState<V2DeclineState>(decline.bind(null, deviceId), { error: null });
    return (
        <>
            <h1 className={headingClass}>One more step to <span className="text-crimson">ride.</span></h1>
            <p className={ledeClass}>Enter a sponsor code or check an existing seat. Codes shared through Discord still work.</p>
            {previousSponsorRevoked && (
                <HelpPanel title="Previous sponsor access ended">
                    The friend who sponsored this account no longer has a membership. Enter a new sponsor code below.
                </HelpPanel>
            )}
            <div className="mb-5 mt-8 flex items-center gap-4 font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold after:h-px after:flex-1 after:bg-gold/25">
                Have a sponsor?
            </div>
            <SponsorClaimForm action={claim.bind(null, deviceId)} />
            <form action={declineAction} className="mt-6">
                <LoadingButton className={textButtonClass} pendingText="Declining…">I don&rsquo;t have a sponsor</LoadingButton>
                {declined.error !== null && <p role="alert" className={alertClass}><NightlyErrorText message={declined.error} /></p>}
            </form>
            <HelpPanel title="Already have access?" action={(
                <form action={retry}>
                    <LoadingButton className={secondaryButtonClass} pendingText="Checking…">Check access again</LoadingButton>
                </form>
            )}>
                <Link className="text-gold underline" href="/account" prefetch={false} target="_blank" rel="noopener noreferrer">Open your account in a new tab</Link>
                {" "}and link the Discord account your friend sponsored or your own membership. Return here to check again.
                If Discord is linked to another login, restart the installer and sign in with that Discord account.
            </HelpPanel>
        </>
    );
}

/** Points an account without a funding source to the account page, where memberships and Discord are linked. */
export function LinkMembershipHelp({ children }: { children: ReactNode }) {
    return (
        <HelpPanel
            title="Link a membership"
            action={<Link className={`${secondaryButtonClass} shrink-0`} href="/account" prefetch={false}>Open account page</Link>}
        >
            {children}
        </HelpPanel>
    );
}
