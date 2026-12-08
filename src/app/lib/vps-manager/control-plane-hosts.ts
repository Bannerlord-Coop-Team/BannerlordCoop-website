import { requestRegisteredVpsInventory } from "@/app/lib/control-plane/registered-vps-inventory";
import { withAccessToken, type AccessTokenLookup } from "@/app/lib/supabase/access-token";
import { toControlPlaneHost } from "../../../../supabase/functions/_shared/registered-vps-inventory";
import type { ControlPlaneHostReads } from "./types";

/** Reads the CP's registered hosts through the browser's existing `vps-hosts` admin read, without live telemetry. */
export function createControlPlaneHostReads(accessToken: AccessTokenLookup): ControlPlaneHostReads {
    return {
        listHosts: withAccessToken(accessToken, async (token, signal) => {
            const inventory = await requestRegisteredVpsInventory(token, false, signal);
            return inventory.hosts.map(toControlPlaneHost);
        }),
    };
}
