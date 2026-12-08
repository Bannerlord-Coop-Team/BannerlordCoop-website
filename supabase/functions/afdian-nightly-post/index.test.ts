import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { AfdianPublishError, buildNightlyPost, createAfdianNightlyClient, type AfdianNightlyClient } from "../_shared/afdian-nightly/afdian.ts";
import { createGithubNightlyReleaseSource } from "../_shared/afdian-nightly/github.ts";
import { nightlyPostFailureMessage, runNightlyPost } from "../_shared/afdian-nightly/publish.ts";
import { parseNightlyRelease, type NightlyRelease } from "../_shared/afdian-nightly/release.ts";
import { createAfdianNightlyWebhookHandler } from "../_shared/afdian-nightly/webhook.ts";

const secret = "webhook-secret-with-at-least-32-characters";
const now = new Date("2026-12-06T10:30:00.000Z");
const signed = "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc123";
const clientUrl = `https://account.r2.cloudflarestorage.com/bannerlordcoop-patron-nightlies/nightly/clients/a/Coop.7z?${signed}`;
const serverUrl = `https://account.r2.cloudflarestorage.com/bannerlordcoop-patron-nightlies/nightly/windows/b/Server.7z?${signed}`;
const envelope = { from: "admin@bannerlordcoop.com", recipients: ["ops@example.com"] };

// The manifest the nightly workflow writes, with any field overridden.
function manifest(afdian: Record<string, unknown> = {}, releaseDate = "2026-12-05") {
    return JSON.stringify({ version: 1, releaseDate, afdian: { clientUrl, serverUrl, expiresAt: "2026-12-07T22:24:28.6236434Z", ...afdian } });
}

// A completed nightly packaging run delivery, with any workflow_run field overridden.
function delivery(run: Record<string, unknown> = {}, repository = "Bannerlord-Coop-Team/BannerlordCoop.DedicatedServer") {
    return JSON.stringify({
        action: "completed", repository: { full_name: repository },
        workflow_run: { id: 47636686496, path: ".github/workflows/package-nightly.yml", event: "workflow_dispatch", conclusion: "success", ...run },
    });
}

// Sends a body through the handler signed with `key`, returning the response and the run ids it started.
async function deliver(body: string, { event = "workflow_run", key = secret } = {}) {
    const started: number[] = [];
    const handler = createAfdianNightlyWebhookHandler({ webhookSecret: secret, post: async (runId) => { started.push(runId); }, waitUntil: () => {} });
    const response = await handler(new Request("https://example.test/functions/v1/afdian-nightly-post", {
        method: "POST", body,
        headers: { "x-github-event": event, "x-hub-signature-256": `sha256=${createHmac("sha256", key).update(body).digest("hex")}` },
    }));
    return { status: response.status, started };
}

// Builds a one-entry ZIP the way Actions artifacts are: DEFLATE with sizes deferred to a data descriptor.
function artifactZip(name: string, text: string): Uint8Array<ArrayBuffer> {
    const data = Buffer.from(text);
    const compressed = deflateRawSync(data);
    const fileName = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(fileName.length, 26);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0); descriptor.writeUInt32LE(compressed.length, 8); descriptor.writeUInt32LE(data.length, 12);
    const directoryOffset = local.length + fileName.length + compressed.length + descriptor.length;
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(fileName.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
    end.writeUInt32LE(entry.length + fileName.length, 12); end.writeUInt32LE(directoryOffset, 16);
    return new Uint8Array(Buffer.concat([local, fileName, compressed, descriptor, entry, fileName, end]));
}

// A parsed release for the publish tests.
function release(): NightlyRelease {
    return parseNightlyRelease(manifest(), now);
}

// An Afdian client that records published posts and can be told the title exists or the publish fails.
function afdian(options: { existing?: boolean; failure?: Error } = {}) {
    const published: string[] = [];
    const client: AfdianNightlyClient = {
        hasPostTitled: async () => options.existing ?? false,
        publish: async (post) => {
            if (options.failure) throw options.failure;
            published.push(post.title);
            return "post-1";
        },
    };
    return { client, published };
}

test("starts a post only for signed, completed, successful, dispatched nightly packaging runs", async () => {
    assert.deepEqual(await deliver(delivery()), { status: 202, started: [47636686496] });
    assert.equal((await deliver(delivery(), { key: "another-secret-with-at-least-32-characters" })).status, 401);
    for (const ignored of [
        delivery({ conclusion: "failure" }),
        delivery({ path: ".github/workflows/package-manual.yml" }),
        delivery({ event: "push" }),
        delivery({}, "someone/fork"),
        delivery().replace("\"completed\"", "\"requested\""),
    ]) assert.deepEqual(await deliver(ignored), { status: 200, started: [] });
    assert.deepEqual(await deliver("{}", { event: "ping" }), { status: 200, started: [] });
});

test("reads the release from the run's artifact without sending the GitHub token to blob storage", async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const source = createGithubNightlyReleaseSource(async (input, init) => {
        const url = String(input);
        requests.push({ url, authorization: new Headers(init?.headers).get("authorization") });
        if (url.endsWith("/artifacts?per_page=100")) {
            return Response.json({ artifacts: [
                { id: 7, name: "mapping-coop-d409adb275ac8b0858eecdd70ed3d3798b25343c", expired: false },
                { id: 9, name: "dedicated-server-release-d409adb275ac8b0858eecdd70ed3d3798b25343c", expired: false },
            ] });
        }
        if (url.endsWith("/artifacts/9/zip")) return new Response(null, { status: 302, headers: { location: "https://blob.example.test/a.zip?sig=1" } });
        return new Response(artifactZip("server-release.json", `﻿${manifest()}`));
    }, "github-token", () => now);

    assert.deepEqual(await source(47636686496), release());
    assert.deepEqual(requests.map((request) => request.authorization), ["Bearer github-token", "Bearer github-token", null]);
});

test("rejects manifests whose Afdian links are expired or outside the Patron bucket", () => {
    assert.throws(() => parseNightlyRelease(manifest({ expiresAt: "2026-12-06T10:29:59.000Z" }), now), /already expired/u);
    assert.throws(() => parseNightlyRelease(manifest({ clientUrl: "https://evil.example.test/Coop.7z" }), now), /outside the Patron bucket/u);
    assert.throws(() => parseNightlyRelease(manifest({ serverUrl: serverUrl.replace(`?${signed}`, "") }), now), /outside the Patron bucket/u);
    assert.throws(() => parseNightlyRelease(manifest({}, "2026-02-30"), now), /release date/u);
});

test("posts the bilingual title Bot_UP used, as plain text with bare links and the expiry in UTC and Beijing time", () => {
    const post = buildNightlyPost(release());
    assert.equal(post.title, "每日构建 - 2026年12月5日 / Nightly Build - December 5, 2026");
    assert.equal(post.plan_ids, ",64ad88e67d4a11f1aa175254001e7c00");
    assert.equal(post.is_public, 0);
    assert.ok(post.content.includes(`Client download\n${clientUrl}\n\nWindows dedicated server download\n${serverUrl}\n`));
    assert.ok(!post.content.includes("<"), "Afdian shows HTML tags literally");
    assert.ok(post.content.includes("下载链接将于 2026年12月8日 06:24（北京时间）失效。"));
    assert.ok(post.content.includes("These download links expire on December 7, 2026 at 22:24 UTC."));
});

test("reports an expired login cookie, a refused post and an unanswered publish as different failures", async () => {
    const publishReplying = (reply: () => Promise<Response>) => createAfdianNightlyClient(reply as typeof fetch, "creator", "cookie")
        .publish(buildNightlyPost(release()));
    await assert.rejects(publishReplying(async () => Response.json({ ec: 40101, em: "请重新登录", data: {} })), { reason: "session_expired" });
    await assert.rejects(publishReplying(async () => Response.json({ ec: 400, em: "bad", data: {} })), { reason: "rejected" });
    await assert.rejects(publishReplying(async () => { throw new TypeError("network"); }), { reason: "unknown_outcome" });
    await assert.rejects(publishReplying(async () => new Response("<html>", { status: 502 })), { reason: "unknown_outcome" });
    assert.equal(await publishReplying(async () => Response.json({ ec: 200, data: { post_id: "abc" } })), "abc");
});

test("skips the post when Afdian already shows that day's title or the run uploaded no release", async () => {
    const existing = afdian({ existing: true });
    await runNightlyPost(1, { loadRelease: async () => release(), afdian: existing.client, alert: async () => assert.fail("no alert") });
    const dryRun = afdian();
    await runNightlyPost(1, { loadRelease: async () => null, afdian: dryRun.client, alert: async () => assert.fail("no alert") });
    const fresh = afdian();
    await runNightlyPost(1, { loadRelease: async () => release(), afdian: fresh.client, alert: async () => assert.fail("no alert") });
    assert.deepEqual([existing.published, dryRun.published, fresh.published.length], [[], [], 1]);
});

test("emails a renew-the-cookie alert when Afdian asks to log in again", async () => {
    const alerts: unknown[] = [];
    const expired = new AfdianPublishError("session_expired", "Afdian asked to log in again (ec 40101)");
    await runNightlyPost(42, { loadRelease: async () => release(), afdian: afdian({ failure: expired }).client, alert: async (_runId, error) => { alerts.push(error); } });

    assert.deepEqual(alerts, [expired]);
    const message = nightlyPostFailureMessage(42, expired, envelope);
    assert.equal(message.subject, "[BannerlordCoop] Afdian nightly post failed");
    assert.match(message.text, /AFDIAN_ACCESS_TOKEN secret of the afdian-nightly-post function/u);
    assert.match(message.text, /actions\/runs\/42/u);
});
