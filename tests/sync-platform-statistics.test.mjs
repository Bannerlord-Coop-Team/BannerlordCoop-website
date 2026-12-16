import assert from "node:assert/strict";
import test from "node:test";
import { STEAM_WORKSHOP_ITEM_ID } from "../supabase/functions/_shared/platform-statistics.ts";

test("platform sync reports write failures without disclosing upstream data", async (t) => {
  const settings = new Map([
    ["SUPABASE_URL", "https://storage.example.test"],
    ["PLATFORM_SYNC_TOKEN", crypto.randomUUID()],
    ["SUPABASE_SERVICE_ROLE_KEY", crypto.randomUUID()],
  ]);
  let sync;
  const previous = globalThis.Deno;
  globalThis.Deno = { env: settings, serve(handler) { sync = handler; } };
  t.after(() => { if (previous === undefined) delete globalThis.Deno; else globalThis.Deno = previous; });
  await import("../supabase/functions/sync-platform-statistics/index.ts");
  const log = t.mock.method(console, "error", () => {});
  let failure;
  t.mock.method(globalThis, "fetch", async (url) => {
    const host = new URL(url).hostname;
    if (host === "api.steampowered.com") return Response.json({ response: {
      publishedfiledetails: [{ publishedfileid: STEAM_WORKSHOP_ITEM_ID, subscriptions: 7 }],
    } });
    if (host === "www.moddb.com") return new Response("Downloads 24 Downloads Today");
    assert.equal(host, "storage.example.test");
    return failure();
  });
  const run = () => sync(new Request("https://sync.example.test", {
    method: "POST", headers: { authorization: "Bearer " + settings.get("PLATFORM_SYNC_TOKEN") },
  }));
  let discarded = 0;
  failure = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode("private upstream detail")); },
    cancel() { discarded++; },
  }), { status: 503 });
  for (const status of [503, null]) {
    const reply = await run();
    assert.equal(reply.status, 502);
    const { results } = await reply.json();
    for (const [index, platform] of ["steam", "moddb"].entries()) {
      assert.deepEqual(results.find((result) => result.platform === platform),
        { platform, status: "failed", reason: "statistics_write_failed" });
      assert.deepEqual(log.mock.calls[index].arguments, ["Platform statistics write failed", { platform, status }]);
    }
    assert.equal(log.mock.callCount(), 2);
    log.mock.resetCalls();
    failure = () => { throw new Error("private transport detail"); };
  }
  assert.equal(discarded, 2);
  failure = () => new Response(null, { status: 201 });
  const success = await run();
  assert.equal(success.status, 200);
  assert.equal((await success.json()).synced, true);
  assert.equal(log.mock.callCount(), 0);
});
