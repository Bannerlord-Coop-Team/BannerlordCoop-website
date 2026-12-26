import assert from "node:assert/strict";
import test from "node:test";
import { advancedStartDefaults } from "../../../../supabase/functions/_shared/advanced-start";
import { advancedStartRefusal } from "./advanced-starts";

test("only gameplay targets carrying overrides need a build that supports starting options", () => {
    const t = (key: string) => key;
    const custom = { advancedStart: { ...advancedStartDefaults, king: false } };
    for (const version of ["0.1.9", null]) {
        assert.equal(advancedStartRefusal(version, null, t), null);
        assert.equal(advancedStartRefusal(version, { advancedStart: advancedStartDefaults }, t), null);
        assert.equal(advancedStartRefusal(version, custom, t), "advancedStart.requires");
    }
    assert.equal(advancedStartRefusal("0.1.10", custom, t), null);
});
