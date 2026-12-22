import { SEAT_ACCOUNT_FIELD } from "@/app/lib/nightly/form-fields";
import type { V2PortalData, V2Seat } from "@/app/lib/nightly/v2-client";
import { RemoveSeatForm, type CreateCodeAction, type RemoveSeatAction } from "./SponsorPortalForms";
import { SeatAddedDate, SponsorPortalLayout } from "./SponsorPortalLayout";

/** Renders the signed-in sponsor's website-account seats with the create-code and remove-seat actions (v2). */
export function V2SponsorPortal({ data, createCode, removeSeat }: {
    data: V2PortalData;
    createCode: CreateCodeAction;
    removeSeat: RemoveSeatAction;
}) {
    return (
        <>
            <SponsorPortalLayout
                lede="Create a code for friends to enter when their installer asks for a sponsor. Their access lasts while your account keeps a linked membership."
                used={data.seats.length}
                seatLimit={data.seatLimit}
                createCode={createCode}
            >
                {data.seats.map((seat) => <V2SeatRow key={seat.accountId} seat={seat} removeSeat={removeSeat} />)}
            </SponsorPortalLayout>
            <p className="mt-3 text-xs leading-5 text-foreground-dim">
                A removed friend can use your current code again until you create a new one.
            </p>
        </>
    );
}

/** Renders one sponsored account, by display name when it has one, with its remove action. */
function V2SeatRow({ seat, removeSeat }: { seat: V2Seat; removeSeat: RemoveSeatAction }) {
    const name = seat.label ?? "Unnamed account";
    return (
        <li className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex min-w-0 flex-col gap-1">
                <strong className="break-all font-semibold text-foreground">{name}</strong>
                <SeatAddedDate createdAt={seat.createdAt} />
            </span>
            <RemoveSeatForm action={removeSeat} field={SEAT_ACCOUNT_FIELD} value={seat.accountId} accountLabel={name} />
        </li>
    );
}
