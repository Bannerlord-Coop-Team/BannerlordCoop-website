// The one place VPS Manager money is turned into text: the API sends integer USD microcents (1 USD = 100,000,000).
const MICROCENTS_PER_CENT = 1_000_000;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Formats integer USD microcents as dollars and cents, rounding half up to the nearest cent. */
export function formatUsdMicrocents(amountMicrocents: number): string {
    return usd.format(roundedCents(amountMicrocents) / 100);
}

/** Formats integer USD microcents as a plain decimal such as "1234.50", rounded as the page shows it, for CSV (EXP6). */
export function formatUsdDecimal(amountMicrocents: number): string {
    return (roundedCents(amountMicrocents) / 100).toFixed(2);
}

/** Rounds microcents half up to whole cents. */
function roundedCents(amountMicrocents: number): number {
    return Math.floor((amountMicrocents + MICROCENTS_PER_CENT / 2) / MICROCENTS_PER_CENT);
}

/** Adds microcent amounts; integers stay exact up to about 90 million USD. */
export function sumMicrocents(amounts: readonly number[]): number {
    return amounts.reduce((total, amount) => total + amount, 0);
}

/** Splits a microcent amount evenly, rounding half up to a whole microcent. */
export function divideMicrocents(amountMicrocents: number, divisor: number): number {
    return Math.floor(amountMicrocents / divisor + 0.5);
}
