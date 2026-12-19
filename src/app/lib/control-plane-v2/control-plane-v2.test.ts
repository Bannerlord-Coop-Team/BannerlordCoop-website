import assert from "node:assert/strict";
import test from "node:test";
import { joinAddress, operationOutcome, parseServerGuid, type V2ServerView } from "./contract";
import { groupWorlds } from "@/app/components/servers-v2/CampaignsCard";
import { hasConsole, type ServerState } from "@/app/components/servers-v2/use-server";
import { ControlPlaneV2OriginError, controlPlaneV2Origin } from "./origin";

const GUID = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const server = { server_guid: GUID, slot_id: "slot-1", external_port: 7210, image_digest: "sha256:a", release_channel: "stable" } as V2ServerView;

test("an unset V2 origin turns V2 off and never falls back to another address", () => {
    assert.equal(controlPlaneV2Origin(undefined), null);
    assert.equal(controlPlaneV2Origin(""), null);
});

test("the V2 origin accepts a bare HTTPS origin, and loopback HTTP only under next dev", () => {
    assert.equal(controlPlaneV2Origin("https://v2.example.com/", "production"), "https://v2.example.com");
    assert.equal(controlPlaneV2Origin("http://127.0.0.1:38100", "development"), "http://127.0.0.1:38100");
    for (const value of ["http://127.0.0.1:38100", "http://v2.example.com", "https://v2.example.com/v2", "https://user@v2.example.com", "v2.example.com"]) {
        assert.throws(() => controlPlaneV2Origin(value, "production"), ControlPlaneV2OriginError, value);
    }
});

test("only a server GUID reaches the API path", () => {
    assert.equal(parseServerGuid(GUID.toUpperCase()), GUID);
    for (const value of ["", "..", `${GUID}/stop`, `${GUID}\n`, GUID.slice(1)]) assert.equal(parseServerGuid(value), null, value);
});

test("the join address is copied in full, shown short, and absent while the server has no port", () => {
    assert.deepEqual(joinAddress(server), { full: `${GUID}.bannerlordcoop.com:7210`, short: "3f2a9c1e…bannerlordcoop.com:7210" });
    assert.equal(joinAddress({ ...server, external_port: null }), null);
});

test("an operation that left no trace of success is reported as failed, or as unknown when nothing can prove it", () => {
    const before = { server, newestBackupId: "old" };
    assert.equal(operationOutcome("backup", before, { server, newestBackupId: "new" }), "done");
    assert.equal(operationOutcome("backup", before, before), "failed");
    assert.equal(operationOutcome("move", before, before), "failed");
    assert.equal(operationOutcome("move", before, { ...before, server: { ...server, slot_id: "slot-2" } }), "done");
    assert.equal(operationOutcome("wake", { ...before, server: { ...server, slot_id: null } }, before), "done");
    assert.equal(operationOutcome("update", before, before), "unknown");
    assert.equal(operationOutcome("restore", before, before), "unknown");
});

test("the console stays closed while a server sleeps or wakes, and open while a running one is backed up", () => {
    const state = (kind: string, operation: string | null, placed = true) => ({ server: { ...server, slot_id: placed ? "slot-1" : null }, status: { kind, active_operation: operation } }) as ServerState;
    assert.equal(hasConsole(state("OFFLOADED", null, false)), false);
    assert.equal(hasConsole(state("BUSY", "wake", false)), false);
    assert.equal(hasConsole(state("BUSY", "wake")), false);
    assert.equal(hasConsole(state("BUSY", "backup")), true);
    assert.equal(hasConsole(state("RUNNING", null)), true);
});

test("a campaign's two files are listed and deleted as one", () => {
    const files = ["March.sav", "March.json", "saveauto1.backup1.sav"].map((file_name) => ({ file_name, size_bytes: 1 }));
    assert.deepEqual(groupWorlds(files).map(({ name, files: own }) => [name, own.length]), [["March", 2], ["saveauto1.backup1", 1]]);
});
