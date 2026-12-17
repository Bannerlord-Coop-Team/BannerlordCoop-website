"use client";

import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { RemoveSeatState } from "@/app/lib/nightly/flows";
import { SEAT_ACCOUNT_FIELD } from "@/app/lib/nightly/form-fields";
import type { V2PortalData, V2Seat } from "@/app/lib/nightly/v2-client";
import { useActionState } from "react";
import { NightlyErrorText } from "./NightlySupport";
import { CreateSponsorCodeForm, type CreateCodeAction, type RemoveSeatAction } from "./SponsorPortalForms";
import { headingClass, ledeClass, textButtonClass } from "./styles";

const seatDateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Renders the signed-in sponsor's website-account seats with the create-code and remove-seat actions (v2). */
export function V2SponsorPortal({ data, createCode, removeSeat }: {
    data: V2PortalData;
    createCode: CreateCodeAction;
    removeSeat: RemoveSeatAction;
}) {
    const used = data.seats.length;
    return (
        <>
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className={headingClass}>Your <span className="text-crimson">warband.</span></h1>
                    <p className={ledeClass}>
                        Create a code for friends to enter when their installer asks for a sponsor. Their access lasts while
                        your account keeps a linked membership.
                    </p>
                </div>
                <div className="inline-flex shrink-0 items-center gap-3 self-start border border-gold/25 bg-gold/[0.04] px-4 py-3 lg:self-auto" aria-label={`${used} of ${data.seatLimit} seats used`}>
                    <strong className="font-display text-4xl leading-none text-gold">{used}</strong>
                    <span className="font-label text-[0.65rem] uppercase leading-4 tracking-[0.14em] text-foreground-dim">of {data.seatLimit}<br />seats used</span>
                </div>
            </div>
            <CreateSponsorCodeForm action={createCode} hasSeats={used > 0} seatLimit={data.seatLimit} />
            <section className="mt-10" aria-labelledby="seat-heading">
                <div className="flex items-center justify-between border-b border-gold/25 pb-3">
                    <h2 id="seat-heading" className="font-label text-sm font-semibold uppercase tracking-[0.17em] text-foreground">Sponsored accounts</h2>
                    <span className="font-label text-xs font-semibold uppercase tracking-[0.14em] text-gold">{Math.max(data.seatLimit - used, 0)} open</span>
                </div>
                <ul className="divide-y divide-white/10 border-b border-white/10">
                    {used === 0 && (
                        <li className="py-6 text-sm text-foreground-dim">No seats claimed yet. Create a sponsor code and send it to a friend you trust.</li>
                    )}
                    {data.seats.map((seat) => <V2SeatRow key={seat.accountId} seat={seat} removeSeat={removeSeat} />)}
                </ul>
            </section>
        </>
    );
}

/** Renders one sponsored account, by display name when it has one, with its remove action. */
function V2SeatRow({ seat, removeSeat }: { seat: V2Seat; removeSeat: RemoveSeatAction }) {
    const name = seat.label ?? "Unnamed account";
    const [state, formAction] = useActionState(removeSeat, { error: null } satisfies RemoveSeatState);
    return (
        <li className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex min-w-0 flex-col gap-1">
                <strong className="break-all font-semibold text-foreground">{name}</strong>
                {seat.createdAt !== null && <span className="text-xs text-foreground-dim">Added {seatDateFormat.format(seat.createdAt)}</span>}
            </span>
            <form action={formAction} className="flex flex-col items-start gap-1 sm:items-end">
                <input type="hidden" name={SEAT_ACCOUNT_FIELD} value={seat.accountId} />
                <LoadingButton className={textButtonClass} pendingText="Removing…" aria-label={`Remove access for ${name}`}>Remove access</LoadingButton>
                {state.error !== null && <p role="alert" className="max-w-xs text-xs leading-5 text-[#cf555c]"><NightlyErrorText message={state.error} /></p>}
            </form>
        </li>
    );
}
