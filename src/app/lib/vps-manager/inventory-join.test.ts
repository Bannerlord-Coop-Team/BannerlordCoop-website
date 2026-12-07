import assert from "node:assert/strict";
import { test } from "node:test";
import { joinRegistration } from "./inventory-join";
import { listedVps } from "./test-fixtures";
import type { ControlPlaneHost } from "./types";

test("INV2: a VPS is registered only when the CP has a host with the same provider id and vendor id, ignoring case", () => {
    const hosts: ControlPlaneHost[] = [
        { providerId: "provider-a", vendorId: "Host-1.Example.com", occupiedSlots: 2 },
        { providerId: "provider-b", vendorId: "host-2", occupiedSlots: 1 },
    ];
    const joined = joinRegistration([listedVps("provider-a", "host-1.example.com", "r1"), listedVps("provider-a", "host-2", "r1")], hosts);

    assert.equal(joined[0].controlPlaneHost?.occupiedSlots, 2);
    assert.equal(joined[1].controlPlaneHost, null, "the same vendor id under another provider is a different VPS");
});
