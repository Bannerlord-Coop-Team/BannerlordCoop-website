import type { MonthSpend } from "./expenses";
import { formatUsdDecimal } from "../../../../supabase/functions/_shared/vps-manager-money";

// Builds the actual spend CSV export in the browser from the rows the card already shows (EXP6); nothing is sent anywhere.

const EMPTY_CELL = "";
// A leading = + - @ or control character would make a spreadsheet run the cell as a formula.
const FORMULA_START = /^[=+\-@\t\r]/u;
// A separator, quote or line break makes a cell need RFC 4180 quoting.
const NEEDS_QUOTES = /[",\r\n]/u;

/** The actual spend card's rows as CSV: one line per month, provider and region (EXP2, EXP6). */
export function actualSpendCsv(months: readonly MonthSpend[]): string {
    const header = ["month", "provider", "region", "amount_usd", "source"];
    return csvText(header, months.flatMap((month) => month.rows.map((row) => [
        month.month,
        row.providerName,
        row.regionId ?? EMPTY_CELL,
        formatUsdDecimal(row.amountMicrocents),
        priceSource(row.manual),
    ])));
}

/** Names where a price came from: the vendor, or the manager's config price table (EXP7). */
function priceSource(manual: boolean): string {
    return manual ? "manual" : "vendor";
}

/** Joins a header and rows into RFC 4180 CSV with CRLF line ends. */
function csvText(header: readonly string[], rows: readonly (readonly string[])[]): string {
    return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Quotes a cell when it holds a separator, quote or line break, and defuses spreadsheet formulas. */
function csvCell(value: string): string {
    const safe = FORMULA_START.test(value) ? `'${value}` : value;
    if (!NEEDS_QUOTES.test(safe)) return safe;
    return `"${safe.replaceAll('"', '""')}"`;
}
