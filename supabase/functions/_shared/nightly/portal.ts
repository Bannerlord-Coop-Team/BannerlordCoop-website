import type { GatewayQueries } from "./database.ts";
import { isDiscordSnowflake, isSeatId } from "./formats.ts";
import { GatewayError } from "./http.ts";
import { seats, type Subjects } from "./sponsor-pool.ts";
import { withdrawSeat } from "./withdrawals.ts";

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
    return held.map(({ friend, created_at }) => ({
        friend, created_at, label: isDiscordSnowflake(friend) ? `Discord account ${friend}` : names.get(friend) ?? null,
    }));
}

/** Only original friend IDs match. Never follow their current Discord link to another seat. */
export async function removeSelected(tx: GatewayQueries, owner: Subjects, id: unknown, now: number): Promise<void> {
    if (!isSeatId(id)) throw new GatewayError(400, "invalid_request");
    const selected = (await seats(tx, owner, "sponsor")).find((seat) => seat.friend === id);
    if (!selected) throw new GatewayError(400, "reservation_changed");
    await withdrawSeat(tx, selected, now);
}
