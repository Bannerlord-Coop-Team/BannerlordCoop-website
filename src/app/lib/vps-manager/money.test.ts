import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsdMicrocents } from "../../../../supabase/functions/_shared/vps-manager-money";
import { divideMicrocents, matchesUsdText } from "./money";

test("EXP3: integer microcents format as USD rounded half up to the cent", () => {
    assert.equal(formatUsdMicrocents(0), "$0.00");
    assert.equal(formatUsdMicrocents(123_456_789), "$1.23");
    assert.equal(formatUsdMicrocents(499_999), "$0.00");
    assert.equal(formatUsdMicrocents(500_000), "$0.01");
    assert.equal(formatUsdMicrocents(1_234_567_800_000_000), "$12,345,678.00");
});

test("EXP4: a per-slot share rounds half up to a whole microcent", () => {
    assert.equal(divideMicrocents(10, 3), 3);
    assert.equal(divideMicrocents(5, 2), 3);
});

test("BIL3: the typed amount must name the amount due as shown, ignoring the dollar sign, commas and spaces", () => {
    const due = 123_450_000_000; // $1,234.50
    assert.equal(matchesUsdText("$1,234.50", due), true);
    assert.equal(matchesUsdText(" 1 234.50 ", due), true);
    assert.equal(matchesUsdText("1234.5", due), false, "the cents are typed as shown");
    assert.equal(matchesUsdText("$1,234.49", due), false);
    assert.equal(matchesUsdText("", due), false);
});
