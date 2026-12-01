import { expect, it } from "vitest";
import { hasCleanReport, nextManifest, publishedScripts, verifyPublishedScripts } from "../../../../scripts/linux-scripts-lib";

it("publishes each runnable script unchanged and reports no verify errors", () => {
    expect(verifyPublishedScripts()).toEqual([]);
    const scripts = publishedScripts();
    expect(scripts.length).toBeGreaterThan(10);
    for (const script of scripts) {
        const entry = nextManifest(
            { scripts: scripts.map((item) => ({ id: item.id, file: item.file, sha256: item.sha256, bytes: item.bytes, attestationUrl: null, virusTotalUrl: `https://www.virustotal.com/gui/file/${item.sha256}`, detections: "0/1", analysed: "2026-01-01" })) },
            scripts,
        ).scripts.find((item) => item.id === script.id);
        expect(entry, script.id).toBeTruthy();
    }
});

it("uses hasCleanReport only for a non-empty clean VirusTotal result", () => {
    expect(hasCleanReport({ sha256: "abc", virusTotalUrl: "https://www.virustotal.com/gui/file/abc", detections: "0/70", analysed: "2026-01-01" })).toBe(true);
    expect(hasCleanReport({ sha256: "abc", virusTotalUrl: "https://www.virustotal.com/gui/file/abc", detections: "0/0", analysed: "2026-01-01" })).toBe(false);
    expect(hasCleanReport({ sha256: "abc", virusTotalUrl: "https://www.virustotal.com/gui/file/abc", detections: "1/70", analysed: "2026-01-01" })).toBe(false);
    expect(hasCleanReport({ sha256: "abc", virusTotalUrl: "https://www.virustotal.com/gui/file/nope", detections: "0/70", analysed: "2026-01-01" })).toBe(false);
});

it("a script whose bytes change loses its VirusTotal result and attestation, and an unchanged one keeps them", () => {
    const current = {
        scripts: [
            { id: "keep", file: "keep.sh", sha256: "aaa", bytes: 3, attestationUrl: "https://example.com/keep", virusTotalUrl: "https://www.virustotal.com/gui/file/aaa", detections: "0/70", analysed: "2026-01-01" },
            { id: "change", file: "change.sh", sha256: "bbb", bytes: 3, attestationUrl: "https://example.com/change", virusTotalUrl: "https://www.virustotal.com/gui/file/bbb", detections: "0/70", analysed: "2026-01-01" },
        ],
    };
    const next = nextManifest(current, [
        { id: "keep", file: "keep.sh", sha256: "aaa", bytes: 3, body: "aaa" },
        { id: "change", file: "change.sh", sha256: "ccc", bytes: 3, body: "ccc" },
    ]);
    const keep = next.scripts.find((entry) => entry.id === "keep");
    const change = next.scripts.find((entry) => entry.id === "change");
    expect(keep?.attestationUrl).toBe("https://example.com/keep");
    expect(keep?.detections).toBe("0/70");
    expect(keep?.analysed).toBe("2026-01-01");
    expect(change?.attestationUrl).toBeNull();
    expect(change?.detections).toBeNull();
    expect(change?.analysed).toBeNull();
    expect(change?.virusTotalUrl).toBe("https://www.virustotal.com/gui/file/ccc");
});
