import { unzipSync } from "fflate";
import { Buffer } from "node:buffer";
import { expect, it as test } from "vitest";
import spacedMod from "../../../../tests/fixtures/spaced-mod-id-v1.json";
import { buildModArchive, buildResumableModArchive, compress, ModArchiveError, zipEntrySizes, type ModArchiveProblem, type ModFolderFile } from "./server-mod-archive";
import type { PreparedModArchiveWriter } from "./server-mod-upload-cache";

// Runs under jsdom so SubModule.xml is parsed with the browser's DOMParser, as in production.
const MIB = 1_048_576;

/** Builds a SubModule.xml body; pass `null` to omit a field. */
function submodule(fields: { id?: string | null; name?: string | null; version?: string | null; extra?: string } = {}) {
    const field = (tag: string, value: string | null | undefined, fallback: string) => value === null ? "" : `<${tag} value="${value ?? fallback}"/>`;
    return `﻿<?xml version="1.0" encoding="utf-8"?>\n<Module>${field("Name", fields.name, "Butter Lib")}${field("Id", fields.id, "Bannerlord.ButterLib")}${field("Version", fields.version, "v2.9.18")}${fields.extra ?? ""}<DependedModules><DependedModule Id="Native"/></DependedModules></Module>`;
}

/** Simulates picked files; `size` may be overridden to test bounds without allocating. */
function folder(entries: Record<string, string | Uint8Array>, sizes: Record<string, number> = {}): ModFolderFile[] {
    return Object.entries(entries).map(([path, content]) => {
        const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
        return { webkitRelativePath: path, size: sizes[path] ?? bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer };
    });
}

/** Asserts that building rejects with this problem. */
async function rejects(files: ModFolderFile[], problem: ModArchiveProblem) {
    await expect(buildModArchive(files)).rejects.toMatchObject({ name: "ModArchiveError", problem });
}

test("zips the picked folder under its SubModule.xml Id with the manifest the upload declares", async () => {
    const files = folder({
        "ButterLib-v2.9.18/SubModule.xml": submodule(),
        "ButterLib-v2.9.18/bin/Win64_Shipping_Client/Bannerlord.ButterLib.dll": new Uint8Array([1, 2, 3]),
        "ButterLib-v2.9.18/ModuleData/Languages/ru/strings.xml": "<strings/>",
    });
    const archive = await buildModArchive(files);
    expect(archive.manifest).toEqual({ id: "Bannerlord.ButterLib", name: "Butter Lib", version: "v2.9.18" });
    expect(archive.fileCount).toBe(3);
    const entries = unzipSync(archive.bytes);
    expect(Object.keys(entries).sort()).toEqual([
        "Bannerlord.ButterLib/ModuleData/Languages/ru/strings.xml",
        "Bannerlord.ButterLib/SubModule.xml",
        "Bannerlord.ButterLib/bin/Win64_Shipping_Client/Bannerlord.ButterLib.dll",
    ]);
    expect([...entries["Bannerlord.ButterLib/bin/Win64_Shipping_Client/Bannerlord.ButterLib.dll"]]).toEqual([1, 2, 3]);
    const again = await buildModArchive(folder({
        "ButterLib-v2.9.18/ModuleData/Languages/ru/strings.xml": "<strings/>",
        "ButterLib-v2.9.18/bin/Win64_Shipping_Client/Bannerlord.ButterLib.dll": new Uint8Array([1, 2, 3]),
        "ButterLib-v2.9.18/SubModule.xml": submodule(),
    }));
    expect(again.bytes, "the same folder yields the same archive").toEqual(archive.bytes);
});

test("requires exactly one picked module folder with SubModule.xml at its top level", async () => {
    await rejects([], "no-folder");
    await rejects(folder({ "SubModule.xml": submodule() }), "no-folder");
    await rejects(folder({ "A/SubModule.xml": submodule(), "B/readme.txt": "x" }), "multiple-folders");
    await rejects(folder({ "Modules/ButterLib/SubModule.xml": submodule() }), "no-submodule");
    await rejects(folder({ "ButterLib/submodule.xml": submodule() }), "no-submodule");
    await rejects(folder({ "ButterLib/SubModule.xml": "x" }, { "ButterLib/SubModule.xml": MIB + 1 }), "submodule-invalid");
});

test("keeps the module id's interior space in both the upload manifest and the ZIP directory", async () => {
    const { id, name, version, descriptor } = spacedMod;
    const archive = await buildModArchive(folder({ "original-folder/SubModule.xml": descriptor }));
    expect(archive.manifest).toEqual({ id, name, version });
    expect(Object.keys(unzipSync(archive.bytes))).toEqual([`${id}/SubModule.xml`]);
});

test("accepts a descriptor shaped like a real one, with a comment, a two-line root tag and single-quoted attributes", async () => {
    const { id, name, version } = spacedMod;
    const realShape = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- comment -->\n<Module xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance'\n\txsi:noNamespaceSchemaLocation="https://example.invalid/SubModule.xsd" >\n\t<Id value='${id}' />\n\t<Name value ="${name}"/>\n\t<Version value="${version}"/>\n\t<ModuleType value ="Community"/>\n</Module>`;
    expect((await buildModArchive(folder({ "original-folder/SubModule.xml": realShape }))).manifest).toEqual({ id, name, version });
});

test("reads Id, Name and Version with the runner's rules", async () => {
    const descriptorRest = '<Name value="Bad Id"/><Version value="v1.2.0"/><ModuleType value="Community"/></Module>';
    // A quote inside a comment or processing instruction must not hide the tab in Id from the start-tag scan.
    const quoteInComment = `<!-- <a b="x --><Module><Id value="Bad\tId"/>${descriptorRest}<!-- " -->`;
    const quoteInInstruction = `<?pi <a b="?><Module><Id value="Bad\tId"/>${descriptorRest}<?pi " ?>`;
    const cases: [string, ModArchiveProblem][] = [
        [submodule({ id: null }), "invalid-id"],
        [submodule({ id: "Bad/Id" }), "invalid-id"],
        ...["..", "Bad\\Id", " leading", "trailing ", "two  spaces", "Bad\tId", "Bad\rId", "Bad\nId", "Bad*Id"]
            .map((id): [string, ModArchiveProblem] => [submodule({ id }), "invalid-id"]),
        [quoteInComment, "invalid-id"], [quoteInInstruction, "invalid-id"], [`<Module><Id value='Bad\tId'/>${descriptorRest}`, "invalid-id"],
        [submodule({ id: "CoopNightly" }), "reserved-id"],
        [submodule({ id: "DedicatedServer.Windows" }), "reserved-id"],
        [submodule({ name: null }), "invalid-name"],
        [submodule({ name: " padded" }), "invalid-name"],
        [submodule({ name: "Butter\tLib" }), "invalid-name"],
        [submodule({ version: null }), "invalid-version"],
        [submodule({ version: "v 1" }), "invalid-version"],
        [submodule({ extra: '<ModuleType value="Official"/>' }), "submodule-invalid"],
        [submodule({ extra: '<Official value="true"/>' }), "submodule-invalid"],
        [submodule({ extra: '<Id value="Second"/>' }), "invalid-id"],
        [`<!DOCTYPE Module>${submodule()}`, "submodule-invalid"],
        [submodule({ name: "Butter&#76;ib" }), "submodule-invalid"],
        ["<Module><Id value=\"x\"></Module>", "submodule-invalid"],
    ];
    for (const [xml, problem] of cases) await rejects(folder({ "ButterLib/SubModule.xml": xml }), problem);
    const invalidUtf8 = folder({ "ButterLib/SubModule.xml": new Uint8Array([0x3c, 0xff, 0xfe]) });
    await rejects(invalidUtf8, "submodule-invalid");
    const unreadable = { ...folder({ "ButterLib/SubModule.xml": submodule() })[0], arrayBuffer: () => Promise.reject(new DOMException("Changed", "NotReadableError")) };
    await expect(buildModArchive([unreadable])).rejects.toMatchObject({ name: "NotReadableError" });
    const community = await buildModArchive(folder({ "ButterLib/SubModule.xml": submodule({ extra: '<ModuleType value="Community"/><Official value="false"/>' }) }));
    expect(community.manifest.id).toBe("Bannerlord.ButterLib");
});

test("enforces path, count and size bounds before reading file contents", async () => {
    const base = { "ButterLib/SubModule.xml": submodule() };
    await rejects(folder({ ...base, "ButterLib/bad\\name.dll": "x" }), "invalid-path");
    await rejects(folder({ ...base, "ButterLib/tab\tname.dll": "x" }), "invalid-path");
    await rejects(folder({ ...base, [`ButterLib/${"d/".repeat(15)}deep.txt`]: "x" }), "invalid-path");
    await rejects(folder({ ...base, [`ButterLib/${"n".repeat(230)}.txt`]: "x" }), "invalid-path");
    await rejects(folder({ ...base, "ButterLib/Readme.txt": "x", "ButterLib/README.txt": "y" }), "duplicate-path");
    await rejects(folder({ ...base, "ButterLib/café.txt": "x", "ButterLib/café.txt": "y" }), "duplicate-path");
    const many: Record<string, string> = { ...base };
    for (let index = 0; index < 5_000; index += 1) many[`ButterLib/f${index}.txt`] = "";
    await rejects(folder(many), "too-many-files");
    await rejects(folder({ ...base, "ButterLib/huge.bin": "x" }, { "ButterLib/huge.bin": 3_000_000_000 }), "too-large-uncompressed");
});

test("streams files in at most 1 MiB reads, awaits the writer and produces a valid stored ZIP", async () => {
    const payload = new Uint8Array(2 * MIB + 7).fill(53);
    const files = folder({ "ButterLib/SubModule.xml": submodule(), "ButterLib/empty.txt": "" });
    let reads = 0;
    files.push({ webkitRelativePath: "ButterLib/payload.bin", size: payload.byteLength,
        arrayBuffer: async () => { throw new Error("whole-file read"); },
        slice: (start, end) => ({ arrayBuffer: async () => {
            expect(end - start).toBeLessThanOrEqual(MIB); reads += 1;
            return payload.slice(start, end).buffer;
        } }),
    });
    const chunks: Uint8Array[] = [];
    let inFlight = false;
    const writer: PreparedModArchiveWriter = {
        async append(bytes) {
            expect(inFlight).toBe(false); inFlight = true;
            await Promise.resolve(); chunks.push(bytes.slice()); inFlight = false;
        },
        async finish(details) {
            expect(inFlight).toBe(false);
            const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
            let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
            return { ...details, bytes };
        },
        abort: async () => { throw new Error("unexpected abort"); },
    };
    const archive = await buildResumableModArchive(files, { writer });
    expect(reads).toBe(3);
    expect(archive.fileCount).toBe(3);
    const entries = unzipSync(archive.bytes);
    expect(Buffer.from(entries["Bannerlord.ButterLib/payload.bin"]).equals(Buffer.from(payload))).toBe(true);
    expect(entries["Bannerlord.ButterLib/empty.txt"]).toEqual(new Uint8Array(0));
    expect(zipEntrySizes(archive.bytes).every(entry => entry.compressed === entry.uncompressed)).toBe(true);
});

test("aborts prepared storage on a bounded writer failure and refuses a large in-memory fallback before reading", async () => {
    let aborted = false;
    const files = folder({ "ButterLib/SubModule.xml": submodule() });
    await expect(buildResumableModArchive(files, { writer: {
        append: async () => { throw new Error("storage full"); },
        finish: async () => { throw new Error("unexpected finish"); },
        abort: async () => { aborted = true; },
    } })).rejects.toThrow("storage full");
    expect(aborted).toBe(true);
    const huge = [...files, { webkitRelativePath: "ButterLib/large.bin", size: 101 * MIB,
        arrayBuffer: async (): Promise<ArrayBuffer> => { throw new Error("must not read"); } }];
    await expect(buildModArchive(huge)).rejects.toMatchObject({ problem: "browser-storage" });
});

test("stores large entries that would exceed the compression ratio and refuses an aggregate bomb", () => {
    const zeros = new Uint8Array(2 * MIB);
    const stored = zipEntrySizes(compress({ "SomeMod/SubModule.xml": new TextEncoder().encode("<Module/>"), "SomeMod/zeros.bin": zeros }));
    const entry = stored.find(item => item.name === "SomeMod/zeros.bin")!;
    expect(entry.uncompressed).toBe(2 * MIB);
    expect(entry.compressed, "stored rather than deflated past 100:1").toBe(2 * MIB);
    const bomb: Record<string, Uint8Array> = {};
    for (let index = 0; index < 17; index += 1) bomb[`SomeMod/part${index}.bin`] = new Uint8Array(MIB);
    expect(() => compress(bomb)).toThrow(ModArchiveError);
    expect(() => compress(bomb)).toThrow("compression-ratio");
});
