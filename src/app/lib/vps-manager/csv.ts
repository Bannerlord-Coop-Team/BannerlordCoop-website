import type { MonthSpend, ProviderRegionRunRate } from "./expenses";
import { formatUsdDecimal } from "./money";

// Builds the Costs tab's CSV exports in the browser from the rows the cards already show (EXP6); nothing is sent anywhere.
const EMPTY_CELL = "";
// A leading = + - @ or control character would make a spreadsheet run the cell as a formula.
const FORMULA_START = /^[=+\-@\t\r]/u;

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

/** The run-rate card's rows as CSV, with per-slot cells empty while the CP join is unknown (EXP4, EXP6). */
export function runRateCsv(rows: readonly ProviderRegionRunRate[]): string {
    const header = ["provider", "region", "vps_count", "monthly_usd", "source", "occupied_slots", "per_occupied_slot_usd"];
    return csvText(header, rows.map((row) => [
        row.providerName,
        row.regionId ?? EMPTY_CELL,
        String(row.vpsCount),
        formatUsdDecimal(row.monthlyMicrocents),
        priceSource(row.manual),
        row.occupiedSlots === null ? EMPTY_CELL : String(row.occupiedSlots),
        row.perSlotMicrocents === null ? EMPTY_CELL : formatUsdDecimal(row.perSlotMicrocents),
    ]));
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
    return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
