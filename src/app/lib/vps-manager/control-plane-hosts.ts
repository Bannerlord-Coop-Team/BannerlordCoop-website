import { requestRegisteredVpsInventory } from "@/app/lib/control-plane/registered-vps-inventory";
import type { HostingAdminVpsHost } from "@/app/lib/control-plane/types";
import { withAccessToken, type AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { ControlPlaneHost, ControlPlaneHostReads } from "./types";

/** Reads the CP's registered hosts through the browser's existing `vps-hosts` admin read, without live telemetry. */
export function createControlPlaneHostReads(accessToken: AccessTokenLookup): ControlPlaneHostReads {
    return {
        listHosts: withAccessToken(accessToken, async (token, signal) => {
            const inventory = await requestRegisteredVpsInventory(token, false, signal);
            return inventory.hosts.map(toControlPlaneHost);
        }),
    };
}

/** Keeps the join key (provider id, vendor service name) and the occupied slot count of one CP host. */
function toControlPlaneHost(host: HostingAdminVpsHost): ControlPlaneHost {
    return { providerId: host.provider, vendorId: host.name, occupiedSlots: host.occupiedSlots.length };
}
