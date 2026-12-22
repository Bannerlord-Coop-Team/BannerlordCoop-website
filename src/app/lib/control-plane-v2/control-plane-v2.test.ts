import assert from "node:assert/strict";
import test from "node:test";
import { joinAddress, parseServerGuid } from "./contract";
import { groupWorlds, listAutosaves } from "@/app/components/servers-v2/worlds";
import { ControlPlaneV2OriginError, controlPlaneV2Origin } from "./origin";

const GUID = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const server = { server_guid: GUID, external_port: 7210 };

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

const save = (file_name: string, saved_at: string | null = null) => ({ file_name, size_bytes: 1, selected: false, saved_at, campaign_day: 3 });

test("a campaign's two files are listed and deleted as one, together with its autosaves", () => {
    const files = ["March.sav", "March.json", "March.backup1.sav", "March.backup1.json", "Winter 1.5.sav"].map((name) => save(name));
    assert.deepEqual(groupWorlds(files).map(({ name, files: own }) => [name, own.length]), [["March", 4], ["Winter 1.5", 1]]);
});

test("the autosaves of every campaign are listed newest first, without those the server cannot date", () => {
    const files = [save("March.sav", "2026-12-22T12:00:00Z"), save("March.backup1.sav", "2026-12-22T11:00:00Z"), save("March.backup1.json"), save("March.backup2.sav"), save("A.b.backup2.sav", "2026-12-22T11:30:00Z")];
    assert.deepEqual(listAutosaves(files).map(({ saveName, world, day }) => [saveName, world, day]), [["A.b.backup2", "A.b", 3], ["March.backup1", "March", 3]]);
});
