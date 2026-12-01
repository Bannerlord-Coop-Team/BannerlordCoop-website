import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const sections = require("../src/app/(linux)/linux/content/sections.json");
const manifest = require("../src/app/(linux)/linux/content/scripts-manifest.json");
const snippets = require("../src/app/(linux)/linux/content/snippets.json");

const publicDir = join(root, "public/linux/scripts");
const manifestPath = join(root, "src/app/(linux)/linux/content/scripts-manifest.json");
const publishedManifestPath = join(publicDir, "scripts-manifest.json");

const EXTENSION = {
    "code.lang.Bash": "sh",
    "code.lang.Text": "txt",
    "code.lang.JSON": "json",
    "code.lang.Dockerfile": "Dockerfile",
    "code.lang.YAML": "yml",
};

function codeIds(node, found) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
        for (const item of node) codeIds(item, found);
        return;
    }
    if (node.type === "code" && typeof node.id === "string" && typeof node.langKey === "string") {
        const extension = EXTENSION[node.langKey];
        if (!extension) throw new Error(`No published extension for ${node.langKey} (${node.id})`);
        found.set(node.id, extension);
    }
    for (const value of Object.values(node)) codeIds(value, found);
}

function scriptText(id) {
    const body = snippets[id];
    if (typeof body !== "string") throw new Error(`Missing script text: ${id}`);
    return body;
}

function publishedScripts() {
    const found = new Map();
    codeIds(sections, found);
    return [...found.keys()].sort().map((id) => {
        const body = scriptText(id);
        return {
            id,
            file: `${id}.${found.get(id)}`,
            body,
            sha256: createHash("sha256").update(body).digest("hex"),
            bytes: Buffer.byteLength(body),
        };
    });
}

mkdirSync(publicDir, { recursive: true });
const scripts = publishedScripts();
const prior = new Map(manifest.scripts.map((entry) => [entry.id, entry]));
const next = scripts.map((script) => {
    const previous = prior.get(script.id);
    const same = previous?.sha256 === script.sha256;
    return {
        id: script.id,
        file: script.file,
        sha256: script.sha256,
        bytes: script.bytes,
        attestationUrl: same ? (previous?.attestationUrl ?? null) : null,
        virusTotalUrl: `https://www.virustotal.com/gui/file/${script.sha256}`,
        detections: same ? (previous?.detections ?? null) : null,
        analysed: same ? (previous?.analysed ?? null) : null,
        ...(same && previous?.engines?.length ? { engines: previous.engines } : {}),
    };
});
const hashesChanged = next.some((entry) => entry.attestationUrl === null && prior.has(entry.id));
const document = {
    repository: manifest.repository,
    upstreamRepository: manifest.upstreamRepository,
    attestationUrl: hashesChanged ? null : manifest.attestationUrl,
    scripts: next,
};
const json = JSON.stringify(document, null, 2) + "\n";
writeFileSync(manifestPath, json);
writeFileSync(publishedManifestPath, json);
for (const script of scripts) writeFileSync(join(publicDir, script.file), script.body);
const sums = scripts.map((script) => `${script.sha256}  ${script.file}`).join("\n") + "\n";
writeFileSync(join(publicDir, "SHA256SUMS"), sums);
for (const name of readdirSync(publicDir)) {
    if (name !== "SHA256SUMS" && name !== "scripts-manifest.json" && !scripts.some((script) => script.file === name)) {
        unlinkSync(join(publicDir, name));
    }
}
console.log(`Published ${scripts.length} Linux guide scripts.`);
