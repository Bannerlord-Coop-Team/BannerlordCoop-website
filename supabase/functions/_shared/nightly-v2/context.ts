import type { GatewayDatabase } from "../nightly/database.ts";
import type { RandomBytes } from "../nightly/tokens.ts";
import type { Entitlements } from "./entitlements.ts";

/** What every v2 route works with, built once at boot. */
export type V2Context = {
    db: GatewayDatabase;
    entitlements: Entitlements;
    discordEntitlements: Entitlements;
    /** Current time in whole epoch seconds, the unit every gateway timestamp column uses. */
    now: () => number;
    random: RandomBytes;
};
