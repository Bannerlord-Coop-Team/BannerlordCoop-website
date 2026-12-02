import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import distroSpecs from "./content/oneshot-distros.json";

type DistroSpec = {
    title: string;
    step1: string;
    step4: string;
    checks: string;
    tools: string;
    seven: string;
    firewall: string;
    summary: string;
};

const distros = distroSpecs as Record<string, DistroSpec>;
const partsDir = join(dirname(fileURLToPath(import.meta.url)), "content/oneshot-parts");

/** Reads one oneshot fragment from its source file. */
function readPart(...bits: string[]): string {
    return readFileSync(join(partsDir, ...bits), "utf8");
}

/** Joins the shared oneshot body with one distro's header, packages, and firewall. */
export function oneshotScript(distroId: string): string {
    const spec = distros[distroId];
    if (!spec) throw new Error(`Unknown oneshot distro: ${distroId}`);
    const header = readPart("headerTemplate.sh")
        .replace("@@TITLE@@", spec.title)
        .replace("@@STEP1@@", spec.step1)
        .replace("@@STEP4@@", spec.step4);
    const checks = readPart("checks", `${spec.checks}.sh`);
    const tools = wrapStep("tools", readPart("tools", `${spec.tools}.sh`));
    const seven = wrapStep("seven", readPart("seven", `${spec.seven}.sh`));
    const firewall = wrapStep("firewall", readPart("firewall", `${spec.firewall}.sh`));
    const summary = readPart("summary", `${spec.summary}.sh`);
    return header + checks + readPart("preflight.sh") + tools + seven + readPart("resolve.sh") + readPart("unpack.sh") + readPart("launcher.sh") + firewall + summary;
}

/** Wraps a distro fragment so reruns skip a step already marked done in COOP_DIR. */
function wrapStep(name: string, text: string): string {
    const body = text.endsWith("\n") ? text : `${text}\n`;
    return `if step_done "${name}"; then
  note "Skipping ${name}: already completed. Delete $STEP_DIR/${name}.done to run it again."
else
${body}  mark_done "${name}"
fi
`;
}
