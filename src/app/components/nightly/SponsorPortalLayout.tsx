import type { ReactNode } from "react";
import { CreateSponsorCodeForm, type CreateCodeAction } from "./SponsorPortalForms";
import { headingClass, ledeClass } from "./styles";

const seatDateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Frames a sponsor portal (v1 and v2): seat count, create-code form and the seat list, whose rows are the children. */
export function SponsorPortalLayout({ lede, used, seatLimit, createCode, children }: {
    lede: ReactNode;
    used: number;
    seatLimit: number;
    createCode: CreateCodeAction;
    children: ReactNode;
}) {
    const open = Math.max(seatLimit - used, 0);
    return (
        <>
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className={headingClass}>Your <span className="text-crimson">warband.</span></h1>
                    <p className={ledeClass}>{lede}</p>
                </div>
                <div className="inline-flex shrink-0 items-center gap-3 self-start border border-gold/25 bg-gold/[0.04] px-4 py-3 lg:self-auto" aria-label={`${used} of ${seatLimit} seats used`}>
                    <strong className="font-display text-4xl leading-none text-gold">{used}</strong>
                    <span className="font-label text-[0.65rem] uppercase leading-4 tracking-[0.14em] text-foreground-dim">of {seatLimit}<br />seats used</span>
                </div>
            </div>
            <CreateSponsorCodeForm action={createCode} hasSeats={used > 0} seatLimit={seatLimit} />
            <section className="mt-10" aria-labelledby="seat-heading">
                <div className="flex items-center justify-between border-b border-gold/25 pb-3">
                    <h2 id="seat-heading" className="font-label text-sm font-semibold uppercase tracking-[0.17em] text-foreground">Sponsored accounts</h2>
                    <span className="font-label text-xs font-semibold uppercase tracking-[0.14em] text-gold">{open} open</span>
                </div>
                <ul className="divide-y divide-white/10 border-b border-white/10">
                    {used === 0 && <EmptySeats />}
                    {children}
                </ul>
            </section>
        </>
    );
}

/** Shows when a seat was claimed; nothing when the date is unknown. */
export function SeatAddedDate({ createdAt }: { createdAt: Date | null }) {
    if (createdAt === null) return null;
    return <span className="text-xs text-foreground-dim">Added {seatDateFormat.format(createdAt)}</span>;
}

/** Explains the empty seat list. */
function EmptySeats() {
    return (
        <li className="flex flex-col gap-2 py-6">
            <strong className="font-display text-lg font-semibold text-foreground">No seats claimed yet.</strong>
            <span className="text-sm text-foreground-dim">Create a sponsor code and send it to a friend you trust.</span>
        </li>
    );
}
