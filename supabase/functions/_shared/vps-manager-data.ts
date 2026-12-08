// VPS Manager data rules shared by the /admin/vps pages and the vps-renewal-alert function: the default manager URL,
// the INV2 registration join, the CP host projection and USD microcent rounding (1 USD = 100,000,000 microcents).
export const DEFAULT_VPS_MANAGER_URL = "https://vps-manager.bannerlordcoop.com";
const MICROCENTS_PER_CENT = 1_000_000;

/** One VPS the control plane has registered, keyed as the manager keys VPSs (INV2), with its occupied slot count. */
export type ControlPlaneHost = { providerId: string; vendorId: string; occupiedSlots: number };

/** Keeps the join key (provider id, vendor service name) and occupied slot count of one `vps-hosts` row, or throws on a malformed row. */
export function toControlPlaneHost(host: { provider: unknown; name: string; occupiedSlots: unknown }): ControlPlaneHost {
    if (typeof host.provider !== "string" || !Array.isArray(host.occupiedSlots)) throw new Error("CP host is invalid");
    return { providerId: host.provider, vendorId: host.name, occupiedSlots: host.occupiedSlots.length };
}

/** The INV2 join key: provider id plus vendor id, ignoring case as the manager does for vendor ids. */
export function vpsJoinKey(providerId: string, vendorId: string): string {
    return `${providerId}\u0000${vendorId.toLowerCase()}`;
}

/** Rounds microcents half up to whole cents. */
export function roundedCents(amountMicrocents: number): number {
    return Math.floor((amountMicrocents + MICROCENTS_PER_CENT / 2) / MICROCENTS_PER_CENT);
}

/** Formats microcents as a plain decimal such as "1234.50", rounded half up to the cent. */
export function formatUsdDecimal(amountMicrocents: number): string {
    return (roundedCents(amountMicrocents) / 100).toFixed(2);
}
