import { readRegisteredVpsInventory } from "../../../../supabase/functions/_shared/registered-vps-inventory";
import { requestControlPlaneAdmin } from "./client";
import type { HostingAdminVpsInventory } from "./types";

export { readRegisteredVpsInventory };

/** Reads every registered host through the browser's `vps-hosts` admin read with the given access token. */
export function requestRegisteredVpsInventory(accessToken: string, includeLiveData: boolean, signal: AbortSignal): Promise<HostingAdminVpsInventory> {
    return readRegisteredVpsInventory((input, pageSignal) => requestControlPlaneAdmin<HostingAdminVpsInventory>({
        accessToken, operation: "vps-hosts", input, signal: pageSignal,
    }), includeLiveData, signal);
}
