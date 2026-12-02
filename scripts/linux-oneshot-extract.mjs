import { writeFileSync } from "node:fs";
import { oneshotScript } from "../src/app/(linux)/linux/oneshot-script.ts";
const distro = process.argv[2] || "ubuntu";
const out = process.argv[3];
const t = oneshotScript(distro);
const marker = "<<'COOP_SETUP_EOF'\n";
const start = t.indexOf(marker);
const end = t.lastIndexOf("\nCOOP_SETUP_EOF\n");
if (start < 0 || end < 0) {
    throw new Error(`inner not found start=${start} end=${end} len=${t.length}`);
}
const inner = t.slice(start + marker.length, end + 1);
if (out) writeFileSync(out, inner);
else process.stdout.write(inner);
