import { formatUsdMicrocents } from "../../../../supabase/functions/_shared/vps-manager-money";

// The website's VPS Manager money helpers over integer USD microcents (1 USD = 100,000,000). The USD text format is
// shared with the vps-renewal-alert function and re-exported for the admin pages that import it from here.
export { formatUsdMicrocents };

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
