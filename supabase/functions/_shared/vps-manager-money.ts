// VPS Manager money rules shared by the /admin/vps pages and the vps-renewal-alert function (1 USD = 100,000,000 microcents).
const MICROCENTS_PER_CENT = 1_000_000;
export const MICROCENTS_PER_USD = 100 * MICROCENTS_PER_CENT;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Rounds microcents half up to whole cents. */
function roundedCents(amountMicrocents: number): number {
    return Math.floor((amountMicrocents + MICROCENTS_PER_CENT / 2) / MICROCENTS_PER_CENT);
}

/** Whether an invoice still owes money: unpaid or overdue with an amount due (BIL1). */
export function owesMoney(status: string, amountDueMicrocents: number): boolean {
    return (status === "unpaid" || status === "overdue") && amountDueMicrocents > 0;
}

/** Formats microcents as a plain decimal such as "1234.50", rounded half up to the cent. */
export function formatUsdDecimal(amountMicrocents: number): string {
    return (roundedCents(amountMicrocents) / 100).toFixed(2);
}

/** Formats microcents as dollars and cents such as "$1,234.50", rounded half up; the pages and the alert email show this. */
export function formatUsdMicrocents(amountMicrocents: number): string {
    return usd.format(roundedCents(amountMicrocents) / 100);
}
