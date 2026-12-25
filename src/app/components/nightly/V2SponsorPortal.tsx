"use client";

import { LoadingButton } from "@/app/components/ui/LoadingButton";
import type { RemoveSeatState } from "@/app/lib/nightly/flows";
import type { V2PortalData, V2Seat } from "@/app/lib/nightly/v2-client";
import Link from "next/link";
import { useActionState } from "react";
import { SupportNote } from "./NightlyNotes";
import { NightlyErrorText } from "./NightlySupport";
import { CreateSponsorCodeForm, type CreateCodeAction } from "./SponsorPortalForms";
import { headingClass, ledeClass, textButtonClass } from "./styles";

type V2RemoveSeatAction = (accountId: string) => Promise<RemoveSeatState>;

const seatDateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Renders the signed-in sponsor's website-account seats with the create-code and remove-seat actions. */
export function V2SponsorPortal({ data, createCode, removeSeat }: {
    data: V2PortalData;
    createCode: CreateCodeAction;
    removeSeat: V2RemoveSeatAction;
}) {
    const used = data.seats.length;
    return (
        <>
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className={headingClass}>Your <span className="text-crimson">warband.</span></h1>
                    <p className={ledeClass}>Friends enter your code on the installer approval page. Existing seats stay active when you replace a code.</p>
                </div>
                <div className="inline-flex shrink-0 items-center gap-3 self-start border border-gold/25 bg-gold/[0.04] px-4 py-3 lg:self-auto" aria-label={`${used} of ${data.seatLimit} seats used`}>
                    <strong className="font-display text-4xl leading-none text-gold">{used}</strong>
                    <span className="font-label text-[0.65rem] uppercase leading-4 tracking-[0.14em] text-foreground-dim">of {data.seatLimit}<br />seats used</span>
                </div>
            </div>
            {data.discordLinked === false && (
                <SupportNote title="Missing friends?">
                    <Link className="text-gold underline" href="/account" prefetch={false}>Link your Discord account</Link>
                    {" "}to see seats you shared there and replace your old Discord code.
                </SupportNote>
            )}
            {used >= data.seatLimit && (
                <SupportNote title="No open seats">
                    Everyone listed keeps access. New friends can join when you have fewer than {data.seatLimit} seats in use.
                </SupportNote>
            )}
            <CreateSponsorCodeForm action={createCode} hasSeats={used > 0} />
            <section className="mt-10" aria-labelledby="seat-heading">
                <h2 id="seat-heading" className="border-b border-gold/25 pb-3 font-label text-sm font-semibold uppercase tracking-[0.17em] text-foreground">Sponsored accounts</h2>
                <ul className="divide-y divide-white/10 border-b border-white/10">
                    {used === 0 && <li className="py-6 text-sm text-foreground-dim">No seats claimed yet.</li>}
                    {data.seats.map((seat) => <V2SeatRow key={seat.accountId} seat={seat} removeSeat={removeSeat} />)}
                </ul>
            </section>
            {used > 0 && <p className="mt-3 text-xs leading-5 text-foreground-dim">To keep a removed friend out, create a new code.</p>}
        </>
    );
}

/** Renders one sponsored account, by display name when it has one, with its remove action. */
function V2SeatRow({ seat, removeSeat }: { seat: V2Seat; removeSeat: V2RemoveSeatAction }) {
    const [state, formAction] = useActionState<RemoveSeatState>(removeSeat.bind(null, seat.accountId), { error: null });
    const name = seat.label ?? "Unnamed account";
    return (
        <li className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex min-w-0 flex-col gap-1">
                <strong className="break-all font-semibold text-foreground">{name}</strong>
                {seat.accountId.startsWith("reserved-") && (
                    <span className="text-xs text-foreground-dim">Reserved until your friend signs in with Discord.</span>
                )}
                {seat.createdAt !== null && <span className="text-xs text-foreground-dim">Added {seatDateFormat.format(seat.createdAt)}</span>}
            </span>
            <form action={formAction} className="flex flex-col items-start gap-1 sm:items-end">
                <LoadingButton className={textButtonClass} pendingText="Removing…" aria-label={`Remove access for ${name}`}>Remove access</LoadingButton>
                {state.error !== null && <p role="alert" className="max-w-xs text-xs leading-5 text-[#cf555c]"><NightlyErrorText message={state.error} /></p>}
            </form>
        </li>
    );
}
