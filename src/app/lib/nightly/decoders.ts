import { SPONSOR_CODE_PATTERN } from "../../../../supabase/functions/_shared/nightly/formats";
import { isRecord, type Decoder } from "./function-call";

// Success-body decoders the v1 and v2 contracts share; undefined marks a body that does not match the contract.

/** Builds a decoder for a reply whose only content is a fixed `outcome`; null is the success value. */
export function decodeOutcome(expected: string): Decoder<null> {
    return (body) => {
        if (!isRecord(body) || body.outcome !== expected) return undefined;
        return null;
    };
}

/** Decodes every portal seat row; one malformed seat means contract drift, so all of them are rejected. */
export function decodeSeats<Seat>(rows: unknown, decodeSeat: Decoder<Seat>): Seat[] | undefined {
    if (!Array.isArray(rows)) return undefined;
    const seats: Seat[] = [];
    for (const row of rows) {
        const seat = decodeSeat(row);
        if (seat === undefined) return undefined;
        seats.push(seat);
    }
    return seats;
}

/** Builds a decoder for a freshly created sponsor code, which each contract sends under its own field name. */
export function decodeSponsorCode(field: "code" | "sponsor_code"): Decoder<string> {
    return (body) => {
        if (!isRecord(body)) return undefined;
        const code = body[field];
        if (typeof code !== "string" || !SPONSOR_CODE_PATTERN.test(code)) return undefined;
        return code;
    };
}
