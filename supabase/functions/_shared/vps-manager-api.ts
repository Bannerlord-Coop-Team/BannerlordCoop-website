// The VPS Manager API's request rules shared by the /admin/vps pages and the vps-renewal-alert function: its production
// origin and the month ranges of expense and invoice reads (EXP2, BIL1): `YYYY-MM`, inclusive, default 12 months, at most 24.
export const DEFAULT_VPS_MANAGER_URL = "https://vps-manager.bannerlordcoop.com";
export type MonthRange = { from: string; to: string };

export const DEFAULT_RANGE_MONTHS = 12;
export const MAXIMUM_RANGE_MONTHS = 24;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/u;

/** The current UTC month as `YYYY-MM`. */
export function currentUtcMonth(now = new Date()): string {
    return monthFromIndex(now.getUTCFullYear() * 12 + now.getUTCMonth());
}

/** The `months` months ending with the current UTC month; by default 12, as the API defaults it. */
export function defaultMonthRange(now = new Date(), months = DEFAULT_RANGE_MONTHS): MonthRange {
    const to = currentUtcMonth(now);
    return { from: monthFromIndex(monthIndex(to) - (months - 1)), to };
}

/** Why the API would refuse this range with `invalid_request`, or null when it is valid. */
export function monthRangeError(range: MonthRange): string | null {
    if (!MONTH.test(range.from) || !MONTH.test(range.to)) return "Pick a start and end month.";
    const span = monthIndex(range.to) - monthIndex(range.from) + 1;
    if (span < 1) return "The start month must not be after the end month.";
    if (span > MAXIMUM_RANGE_MONTHS) return `Pick at most ${MAXIMUM_RANGE_MONTHS} months.`;
    return null;
}

/** Counts months since year 0 so ranges compare and step as integers. */
function monthIndex(month: string): number {
    const [year, number] = month.split("-").map(Number);
    return year * 12 + number - 1;
}

/** Formats a month index back to `YYYY-MM`. */
function monthFromIndex(index: number): string {
    const year = Math.floor(index / 12);
    return `${String(year).padStart(4, "0")}-${String(index - year * 12 + 1).padStart(2, "0")}`;
}
