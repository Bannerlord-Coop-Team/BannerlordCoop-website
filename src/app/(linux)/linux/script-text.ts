import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import snippetFiles from "./content/snippet-files.json";
import { oneshotScript } from "./oneshot-script";

const snippetsDir = join(dirname(fileURLToPath(import.meta.url)), "content/snippets");
const ONESHOT_PREFIX = "code-oneshot-";
const files = snippetFiles as Record<string, string>;

/** The exact text a Copy button writes. Oneshot ids are assembled; every other id is a source file. */
export function scriptText(id: string): string {
    if (id.startsWith(ONESHOT_PREFIX)) return oneshotScript(id.slice(ONESHOT_PREFIX.length));
    const file = files[id];
    if (!file) throw new Error(`Missing script: ${id}`);
    return readFileSync(join(snippetsDir, file), "utf8");
}
