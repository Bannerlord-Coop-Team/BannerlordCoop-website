import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("published Linux installers match the canonical scripts", () => {
    for (const name of ["install.sh", "install-linux.sh"]) {
        const source = readFileSync(new URL(`../installer/${name}`, import.meta.url), "utf8");
        const published = readFileSync(new URL(`../nightly-gateway/public/${name}`, import.meta.url), "utf8");
        assert.equal(published, source.replace(/\r\n?/g, "\n"));
        assert.equal(published.includes("\r"), false);
    }
});
