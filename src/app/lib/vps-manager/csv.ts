import type { RegionRunRate, MonthSpend } from "./expenses";
import { formatUsdDecimal } from "./money";

// Builds the Costs tab's CSV exports in the browser from the rows the cards already show (EXP6); nothing is sent anywhere.
const UNKNOWN_REGION = "";
// A leading = + - @ or control character would make a spreadsheet run the cell as a formula.
const FORMULA_START = /^[=+\-@\t\r]/u;

/** One run-rate row as the run-rate card shows it, with its provider. */
export type RunRateExportRow = RegionRunRate & { providerId: string; providerName: string };

/** The actual spend card's rows as CSV: one line per month, provider and region (EXP2, EXP6). */
export function actualSpendCsv(months: readonly MonthSpend[]): string {
    return csvText(["month", "provider", "region", "amount_usd", "source"], months.flatMap((month) => month.rows.map((row) => [
        month.month, row.providerName, row.regionId ?? UNKNOWN_REGION, formatUsdDecimal(row.amountMicrocents), row.manual ? "manual" : "vendor",
    ])));
}

/** The run-rate card's rows as CSV, with per-slot values left empty while unknown (EXP4, EXP6). */
export function runRateCsv(rows: readonly RunRateExportRow[]): string {
    return csvText(["provider", "region", "vps_count", "monthly_usd", "source", "occupied_slots", "per_occupied_slot_usd"], rows.map((row) => [
        row.providerName, row.regionId ?? UNKNOWN_REGION, String(row.vpsCount), formatUsdDecimal(row.monthlyMicrocents), row.manual ? "manual" : "vendor",
        row.occupiedSlots === null ? "" : String(row.occupiedSlots), row.perSlotMicrocents === null ? "" : formatUsdDecimal(row.perSlotMicrocents),
    ]));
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
