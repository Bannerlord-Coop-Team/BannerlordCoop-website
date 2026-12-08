import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultMonthRange, monthRangeError } from "../../../../supabase/functions/_shared/vps-manager-api";

test("EXP2: the default range is the 12 months ending with the current UTC month, across a year boundary", () => {
    assert.deepEqual(defaultMonthRange(new Date("2026-01-15T00:00:00Z")), { from: "2025-02", to: "2026-01" });
});

test("EXP2: a range of up to 24 months is accepted and a reversed or longer one is refused before any read", () => {
    assert.equal(monthRangeError({ from: "2026-01", to: "2027-12" }), null);
    assert.notEqual(monthRangeError({ from: "2026-01", to: "2028-01" }), null);
    assert.notEqual(monthRangeError({ from: "2026-05", to: "2026-04" }), null);
    assert.notEqual(monthRangeError({ from: "", to: "2026-04" }), null);
});
