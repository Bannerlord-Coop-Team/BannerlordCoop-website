import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { manifestPath, nextManifest, publicDir, publishedManifestPath, publishedScripts } from "./linux-scripts-lib";

mkdirSync(publicDir, { recursive: true });
const scripts = publishedScripts();
const current = JSON.parse(readFileSync(manifestPath, "utf8"));
const document = nextManifest(current, scripts);
const json = `${JSON.stringify(document, null, 2)}\n`;
writeFileSync(manifestPath, json);
writeFileSync(publishedManifestPath, json);
for (const script of scripts) writeFileSync(join(publicDir, script.file), script.body);
writeFileSync(join(publicDir, "SHA256SUMS"), `${scripts.map((script) => `${script.sha256}  ${script.file}`).join("\n")}\n`);
for (const name of readdirSync(publicDir)) {
    if (name !== "SHA256SUMS" && name !== "scripts-manifest.json" && !scripts.some((script) => script.file === name)) {
        unlinkSync(join(publicDir, name));
    }
}
console.log(`Published ${scripts.length} Linux guide scripts.`);
