import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import sections from "../src/app/(linux)/linux/content/sections.json";
import { scriptText } from "../src/app/(linux)/linux/script-text";

export const root = process.cwd();
export const publicDir = join(root, "public/linux/scripts");
export const manifestPath = join(root, "src/app/(linux)/linux/content/scripts-manifest.json");
export const publishedManifestPath = join(publicDir, "scripts-manifest.json");

export { hasCleanReport } from "../src/app/(linux)/linux/published-report";

const EXTENSION: Record<string, string> = {
    "code.lang.Bash": "sh",
    "code.lang.Text": "txt",
    "code.lang.JSON": "json",
    "code.lang.Dockerfile": "Dockerfile",
    "code.lang.YAML": "yml",
};

type Json = { type?: string; id?: string; langKey?: string; [key: string]: unknown };

function codeIds(node: unknown, found: Map<string, string>) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
        for (const item of node) codeIds(item, found);
        return;
    }
    const block = node as Json;
    if (block.type === "code" && typeof block.id === "string" && typeof block.langKey === "string") {
        const extension = EXTENSION[block.langKey];
        if (!extension) throw new Error(`No published extension for ${block.langKey} (${block.id})`);
        found.set(block.id, extension);
    }
    for (const value of Object.values(block)) codeIds(value, found);
}

/** Builds the canonical script list from the guide content and scriptText(). */
export function publishedScripts() {
    const found = new Map<string, string>();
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

type ManifestEntry = {
    id: string;
    file: string;
    sha256: string;
    bytes: number;
    attestationUrl?: string | null;
    virusTotalUrl?: string;
    detections?: string | null;
    analysed?: string | null;
    engines?: string[];
};
type Manifest = { scripts: ManifestEntry[] };

/** Manifest document that keeps prior attestation rows when the bytes are unchanged. */
export function nextManifest(current: Manifest, scripts: ReturnType<typeof publishedScripts>): Manifest {
    const prior = new Map(current.scripts.map((entry) => [entry.id, entry]));
    const next = scripts.map((script) => {
        const previous = prior.get(script.id);
        const same = previous?.sha256 === script.sha256;
        const engines = same && previous && "engines" in previous ? (previous as { engines?: string[] }).engines : undefined;
        return {
            id: script.id,
            file: script.file,
            sha256: script.sha256,
            bytes: script.bytes,
            attestationUrl: same ? (previous?.attestationUrl ?? null) : null,
            virusTotalUrl: `https://www.virustotal.com/gui/file/${script.sha256}`,
            detections: same ? (previous?.detections ?? null) : null,
            analysed: same ? (previous?.analysed ?? null) : null,
            ...(engines?.length ? { engines } : {}),
        };
    });
    return { scripts: next } as Manifest;
}

/** Pure checks for the recorded manifest, the published copy, and each script body. */
export function publishedScriptErrors(input: {
    expected: Manifest;
    recorded: Manifest;
    published: Manifest;
    sums: string;
    fileNames: string[];
    readBody: (file: string) => string | null;
    scripts: ReturnType<typeof publishedScripts>;
}): string[] {
    const { expected, recorded, published, sums, fileNames, readBody, scripts } = input;
    const errors: string[] = [];
    if (JSON.stringify(recorded) !== JSON.stringify(expected)) {
        errors.push("content/scripts-manifest.json is out of date; run npm run publish:linux-scripts");
    }
    if (JSON.stringify(published) !== JSON.stringify(recorded)) {
        errors.push("public/linux/scripts/scripts-manifest.json does not match the content-tree manifest");
    }
    const expectedNames = new Set(["SHA256SUMS", "scripts-manifest.json", ...scripts.map((script) => script.file)]);
    for (const script of scripts) {
        const body = readBody(script.file);
        if (body === null) errors.push(`${script.file} is missing; run npm run publish:linux-scripts`);
        else if (body !== script.body) errors.push(`${script.file} does not match the guide source`);
        const entry = recorded.scripts.find((item) => item.id === script.id);
        if (!entry) errors.push(`${script.id} is missing from the content manifest`);
        else if (entry.sha256 !== script.sha256 || entry.bytes !== script.bytes) {
            errors.push(`${script.id} has a stale hash or byte size in the manifest`);
        }
        if (!sums.includes(`${script.sha256}  ${script.file}`)) errors.push(`SHA256SUMS is missing ${script.file}`);
    }
    for (const name of fileNames) {
        if (!expectedNames.has(name)) errors.push(`unexpected file in public/linux/scripts: ${name}`);
    }
    return errors;
}

/** Checks that published files and checksums still match the content-tree manifest. */
export function verifyPublishedScripts(): string[] {
    const recorded = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
    const scripts = publishedScripts();
    const expected = nextManifest(recorded, scripts);
    const published = JSON.parse(readFileSync(publishedManifestPath, "utf8")) as Manifest;
    const sums = existsSync(join(publicDir, "SHA256SUMS")) ? readFileSync(join(publicDir, "SHA256SUMS"), "utf8") : "";
    return publishedScriptErrors({
        expected,
        recorded,
        published,
        sums,
        fileNames: readdirSync(publicDir),
        readBody: (file) => {
            const path = join(publicDir, file);
            return existsSync(path) ? readFileSync(path, "utf8") : null;
        },
        scripts,
    });
}
