import assert from "node:assert/strict";
import { test } from "node:test";
import { providerStatus, vpsIn } from "./test-fixtures";
import { offeredVpsActions, vpsActionRefusal } from "./vps-lifecycle";

test("TRM1, TRM4, TRM5: a row offers only the actions its provider declares, and undo only while a cancel is pending or unknown", () => {
    const declaresTerm = providerStatus("provider-a", ["term_control", "undo_cancel"]);
    assert.deepEqual(offeredVpsActions(providerStatus("provider-a", ["billing", "reboot", "reinstall"]), vpsIn("running"), false), ["reboot", "reinstall"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", true), false), ["cancel_at_term_end", "undo_cancel"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", false), false), ["cancel_at_term_end"]);
    assert.deepEqual(offeredVpsActions(declaresTerm, vpsIn("running", null), false), ["cancel_at_term_end", "undo_cancel"]);
});

test("TRM5: a reinstall is refused while the provider allowlists no image", () => {
    assert.match(vpsActionRefusal("reinstall", "unregistered", []) ?? "", /allowlists no images/u);
    assert.equal(vpsActionRefusal("reinstall", "unregistered", ["debian-12"]), null);
});
