import { requestControlPlaneAdmin } from "@/app/lib/control-plane/client";
import { readRegisteredVpsInventory } from "@/app/lib/control-plane/registered-vps-inventory";
import type { HostingAdminVpsInventory } from "@/app/lib/control-plane/types";
import { withAccessToken, type AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { ControlPlaneHostReads, CpHost } from "./types";

/** Reads the CP's registered hosts through the browser's existing `vps-hosts` admin read, without live telemetry. */
export function createControlPlaneHostReads(accessToken: AccessTokenLookup): ControlPlaneHostReads {
    return {
        listHosts: withAccessToken(accessToken, async (token, signal) => {
            const inventory = await readRegisteredVpsInventory((input, pageSignal) => requestControlPlaneAdmin<HostingAdminVpsInventory>({
                accessToken: token, operation: "vps-hosts", input, signal: pageSignal,
            }), false, signal);
            return inventory.hosts.map(toCpHost);
        }),
    };
}

/** Keeps the join key (provider id, vendor service name) and the occupied slot count of one CP host. */
function toCpHost(host: HostingAdminVpsInventory["hosts"][number]): CpHost {
    return { providerId: host.provider, vendorId: host.name, occupiedSlots: host.occupiedSlots.length };
}
