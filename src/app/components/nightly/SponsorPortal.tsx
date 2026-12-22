import type { SponsorPortalData, SponsorSeat } from "@/app/lib/nightly/client";
import { SEAT_USER_FIELD } from "@/app/lib/nightly/form-fields";
import { QUALIFYING_ROLES_TEXT, SPONSORED_ACCOUNT_LIMIT } from "../../../../supabase/functions/_shared/nightly/policy";
import { RemoveSeatForm, type CreateCodeAction, type RemoveSeatAction } from "./SponsorPortalForms";
import { SeatAddedDate, SponsorPortalLayout } from "./SponsorPortalLayout";
import { finePrintClass, headingClass, ledeClass, primaryButtonClass } from "./styles";

/** Renders the signed-in sponsor's seats with the create-code and remove-seat actions. */
export function SponsorPortal({ data, createCode, removeSeat }: {
    data: SponsorPortalData;
    createCode: CreateCodeAction;
    removeSeat: RemoveSeatAction;
}) {
    return (
        <SponsorPortalLayout
            lede={(
                <>
                    Create a code for friends to use during installation. Their access remains tied to your current
                    qualifying {QUALIFYING_ROLES_TEXT} Discord role.
                </>
            )}
            used={data.seats.length}
            seatLimit={SPONSORED_ACCOUNT_LIMIT}
            createCode={createCode}
        >
            {data.seats.map((seat, index) => (
                <SeatRow key={seat.discordUserId} seat={seat} index={index} removeSeat={removeSeat} />
            ))}
        </SponsorPortalLayout>
    );
}

/** Renders one sponsored account with its remove action. */
function SeatRow({ seat, index, removeSeat }: { seat: SponsorSeat; index: number; removeSeat: RemoveSeatAction }) {
    return (
        <li className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 py-4 sm:grid-cols-[3rem_minmax(0,1fr)_auto]">
            <span className="font-mono text-xs text-foreground-dim">{String(index + 1).padStart(2, "0")}</span>
            <span className="flex min-w-0 flex-col gap-1">
                <span className="font-label text-[0.65rem] uppercase tracking-[0.13em] text-foreground-dim">Discord account</span>
                <code className="break-all font-mono text-sm text-foreground">{seat.discordUserId}</code>
                <SeatAddedDate createdAt={seat.createdAt} />
            </span>
            <div className="col-start-2 sm:col-start-auto">
                <RemoveSeatForm
                    action={removeSeat}
                    field={SEAT_USER_FIELD}
                    value={seat.discordUserId}
                    accountLabel={`Discord account ${seat.discordUserId}`}
                />
            </div>
        </li>
    );
}

/** Invites an eligible member to sign in to the sponsor portal; flags an expired session when relevant. */
export function SponsorLogin({ expired }: { expired: boolean }) {
    return (
        <>
            <h1 className={headingClass}>Bring your <span className="text-crimson">warband.</span></h1>
            {expired && (
                <p role="status" className="mt-6 max-w-2xl border-l-2 border-gold bg-gold/[0.06] px-4 py-3 text-sm leading-6 text-foreground-muted">
                    Your sponsor session has ended. Sign in again to manage sponsored accounts.
                </p>
            )}
            <p className={ledeClass}>
                Members with a qualifying {QUALIFYING_ROLES_TEXT} role can each share nightly access with up to {SPONSORED_ACCOUNT_LIMIT} Discord
                accounts.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
                <a className={primaryButtonClass} href="/nightly/sponsor/login">
                    Continue with Discord <span aria-hidden="true">&rarr;</span>
                </a>
            </div>
            <p className={finePrintClass}>
                We verify your qualifying {QUALIFYING_ROLES_TEXT} Discord role when you sign in and whenever a sponsored friend installs or updates.
            </p>
        </>
    );
}
