import assert from "node:assert/strict";
import { test } from "node:test";
import { providerStatus, vpsIn } from "./test-fixtures";
import { offeredVpsActions } from "./vps-lifecycle";

test("TRM1, TRM4, TRM5: a row offers only the actions its provider declares, without a pending cancel's cancel or a settled undo", () => {
    const declaresTerm = providerStatus("provider-a", ["term_control", "undo_cancel"]);
    assert.deepEqual(offeredVpsActions(providerStatus("provider-a", ["billing", "reboot", "reinstall"]), vpsIn("running"), false), ["reboot", "reinstall"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", true), false), ["undo_cancel"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", false), false), ["cancel_at_term_end"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", null), false), ["cancel_at_term_end", "undo_cancel"]);
});
