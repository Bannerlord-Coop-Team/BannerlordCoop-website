import { readBoundedBytes } from "../edge-http.ts";
import { isRecord } from "../dto-validation.ts";
import { boundedJson } from "../membership.ts";
import { parseNightlyRelease, type NightlyRelease } from "./release.ts";
import { readZipEntry } from "./zip.ts";

/** The private repository whose nightly packaging runs carry the Afdian download links. */
export const NIGHTLY_SERVER_REPOSITORY = "Bannerlord-Coop-Team/BannerlordCoop.DedicatedServer";

const API = "https://api.github.com";
const RELEASE_ARTIFACT = /^dedicated-server-release-[0-9a-f]{40}$/u;
const MANIFEST_ENTRY = "server-release.json";
const MAXIMUM_LISTING_BYTES = 262_144;
const MAXIMUM_ARCHIVE_BYTES = 65_536;
const MAXIMUM_MANIFEST_BYTES = 16_384;
const REQUEST_TIMEOUT_MS = 10_000;

/** Loads a successful run's nightly release, or null when the run uploaded no release artifact (dry runs). */
export type NightlyReleaseSource = (runId: number) => Promise<NightlyRelease | null>;

/** Reads `server-release.json` from a run's `dedicated-server-release-<sha>` artifact with a read-only Actions token. */
export function createGithubNightlyReleaseSource(fetcher: typeof fetch, token: string, now: () => Date = () => new Date()): NightlyReleaseSource {
    const headers = {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "bannerlordcoop-afdian-nightly-post",
        "x-github-api-version": "2022-11-28",
    };
    return async (runId) => {
        const artifactId = await findReleaseArtifact(fetcher, headers, runId);
        if (artifactId === null) return null;
        const archive = await downloadArtifact(fetcher, headers, artifactId);
        const manifest = await readZipEntry(archive, MANIFEST_ENTRY, MAXIMUM_MANIFEST_BYTES);
        if (manifest === null) throw new Error("Release artifact has no server-release.json");
        return parseNightlyRelease(new TextDecoder("utf-8", { fatal: true }).decode(manifest), now());
    };
}

// Finds the run's unexpired release artifact; more than one would make the post ambiguous.
async function findReleaseArtifact(fetcher: typeof fetch, headers: Record<string, string>, runId: number): Promise<number | null> {
    const url = `${API}/repos/${NIGHTLY_SERVER_REPOSITORY}/actions/runs/${runId}/artifacts?per_page=100`;
    const response = await fetcher(url, { headers, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`GitHub artifact listing returned HTTP ${response.status}`);
    const listing = await boundedJson(response, MAXIMUM_LISTING_BYTES);
    if (!isRecord(listing) || !Array.isArray(listing.artifacts)) throw new Error("GitHub artifact listing is invalid");
    const matches = listing.artifacts.filter((artifact): artifact is Record<string, unknown> => isRecord(artifact)
        && typeof artifact.name === "string" && RELEASE_ARTIFACT.test(artifact.name) && artifact.expired === false);
    if (matches.length === 0) return null;
    if (matches.length > 1) throw new Error("Run has more than one release artifact");
    const { id } = matches[0];
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new Error("GitHub artifact id is invalid");
    return id;
}

// Follows GitHub's one-time redirect by hand so the token is never sent to the blob storage host.
async function downloadArtifact(fetcher: typeof fetch, headers: Record<string, string>, artifactId: number): Promise<Uint8Array> {
    const url = `${API}/repos/${NIGHTLY_SERVER_REPOSITORY}/actions/artifacts/${artifactId}/zip`;
    const redirect = await fetcher(url, { headers, redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const location = redirect.headers.get("location");
    await redirect.body?.cancel();
    if (redirect.status !== 302 || location === null || !location.startsWith("https://")) {
        throw new Error(`GitHub artifact download returned HTTP ${redirect.status}`);
    }
    const archive = await fetcher(location, { redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!archive.ok) throw new Error(`Artifact storage returned HTTP ${archive.status}`);
    return await readBoundedBytes(archive, MAXIMUM_ARCHIVE_BYTES);
}
