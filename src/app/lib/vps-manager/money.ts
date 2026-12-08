import { roundedCents } from "../../../../supabase/functions/_shared/vps-manager-data";

// The website's place for VPS Manager money as text: the API sends integer USD microcents (1 USD = 100,000,000);
// rounding to cents is shared with the vps-renewal-alert function.
export { formatUsdDecimal } from "../../../../supabase/functions/_shared/vps-manager-data";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Formats integer USD microcents as dollars and cents, rounding half up to the nearest cent. */
export function formatUsdMicrocents(amountMicrocents: number): string {
    return usd.format(roundedCents(amountMicrocents) / 100);
}

/** Adds microcent amounts; integers stay exact up to about 90 million USD. */
export function sumMicrocents(amounts: readonly number[]): number {
    return amounts.reduce((total, amount) => total + amount, 0);
}

/** Splits a microcent amount evenly, rounding half up to a whole microcent. */
export function divideMicrocents(amountMicrocents: number, divisor: number): number {
    return Math.floor(amountMicrocents / divisor + 0.5);
}

/** Whether typed text names the amount as it is shown, ignoring the dollar sign, commas and spaces (BIL3's typed confirmation). */
export function matchesUsdText(typed: string, amountMicrocents: number): boolean {
    const plain = (text: string) => text.replace(/[$,\s]/gu, "");
    return typed.trim() !== "" && plain(typed) === plain(formatUsdMicrocents(amountMicrocents));
}
