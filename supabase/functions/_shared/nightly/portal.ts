import type { GatewayQueries } from "./database.ts";
import { isDiscordSnowflake, isSeatHandle } from "./formats.ts";
import { GatewayError } from "./http.ts";
import { type Seat, seats, type Subjects } from "./sponsor-pool.ts";
import { sha256 } from "./tokens.ts";
import { withdrawSeat } from "./withdrawals.ts";

/** A stale form cannot remove a replacement claim, even by the same owner and friend. */
async function handleFor(seat: Seat): Promise<string> {
    return "seat-" + await sha256(JSON.stringify([seat.source, seat.sponsor, seat.friend, seat.created_at, seat.claim_id]));
}

/** Both portals show every original row. Labels are descriptive only and never resolve ownership. */
export async function portalRows(tx: GatewayQueries, owner: Subjects) {
    const held = await seats(tx, owner, "sponsor");
    const accounts = held.map((seat) => seat.friend).filter((friend) => !isDiscordSnowflake(friend));
    const names = new Map<string, string>();
    if (accounts.length) {
        const result = await tx.query<{ id: string; metadata: Record<string, unknown> | null }>(
            "SELECT id, raw_user_meta_data AS metadata FROM auth.users WHERE id = ANY($1::uuid[])", [accounts],
        );
        for (const { id, metadata } of result.rows) {
            for (const field of ["display_name", "full_name", "name", "preferred_username", "user_name"]) {
                const name = metadata?.[field];
                if (typeof name !== "string" || !name.trim()) continue;
                names.set(id, Array.from(name.trim()).slice(0, 64).join(""));
                break;
            }
        }
    }
    const rows = [];
    for (const seat of held) {
        const handle = await handleFor(seat);
        const kind = isDiscordSnowflake(seat.friend) ? "Discord" : "Website";
        const label = names.get(seat.friend) ?? `${kind} seat ${handle.slice(-6)}`;
        rows.push({ handle, label, created_at: seat.created_at });
    }
    return rows;
}

/** The caller holds the verified sponsor identities. Compare against only their active rows. */
export async function removeSelected(tx: GatewayQueries, owner: Subjects, handle: unknown, now: number): Promise<void> {
    if (!isSeatHandle(handle)) throw new GatewayError(400, "invalid_request");
    for (const seat of await seats(tx, owner, "sponsor")) {
        if (await handleFor(seat) !== handle) continue;
        return withdrawSeat(tx, seat, now);
    }
    throw new GatewayError(400, "reservation_changed");
}
