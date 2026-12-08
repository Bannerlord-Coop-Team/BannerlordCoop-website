// VPS Manager money rounding shared by the /admin/vps pages and the vps-renewal-alert function (1 USD = 100,000,000 microcents).
const MICROCENTS_PER_CENT = 1_000_000;

/** Rounds microcents half up to whole cents. */
export function roundedCents(amountMicrocents: number): number {
    return Math.floor((amountMicrocents + MICROCENTS_PER_CENT / 2) / MICROCENTS_PER_CENT);
}

/** Formats microcents as a plain decimal such as "1234.50", rounded half up to the cent. */
export function formatUsdDecimal(amountMicrocents: number): string {
    return (roundedCents(amountMicrocents) / 100).toFixed(2);
}
