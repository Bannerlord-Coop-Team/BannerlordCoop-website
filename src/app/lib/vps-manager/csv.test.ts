import assert from "node:assert/strict";
import { test } from "node:test";
import { actualSpendCsv } from "./csv";
import { USD } from "./test-fixtures";

test("EXP6: the spend CSV has one line per month, provider and region, quoting separators and defusing formulas", () => {
    const csv = actualSpendCsv([{
        month: "2026-11",
        totalMicrocents: 0,
        rows: [
            { providerName: "Vendor, Inc", regionId: "eu-west", amountMicrocents: 12.345 * USD, manual: false },
            { providerName: "=HYPERLINK()", regionId: null, amountMicrocents: 5 * USD, manual: true },
        ],
    }]);

    assert.equal(csv, [
        "month,provider,region,amount_usd,source",
        '2026-11,"Vendor, Inc",eu-west,12.35,vendor',
        "2026-11,'=HYPERLINK(),,5.00,manual",
        "",
    ].join("\r\n"));
});
