import type { GatewayDatabase } from "../nightly/database.ts";
import type { RandomBytes } from "../nightly/tokens.ts";
import type { AccountLabels } from "./account-labels.ts";
import type { Entitlements } from "./entitlements.ts";

/** Everything a v2 route needs, built once at boot and injected so handlers stay free of platform globals. */
export type V2Context = {
    db: GatewayDatabase;
    accountLabels: AccountLabels;
    entitlements: Entitlements;
    /** Current time in whole epoch seconds, the unit every gateway timestamp column uses. */
    now: () => number;
    random: RandomBytes;
};
