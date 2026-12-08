import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_VPS_MANAGER_URL, vpsManagerBaseUrl, VpsManagerError } from "./http-client";
import { createHttpVpsManagerReads } from "./http-reads";

const REQUEST_ID = "00000000-0000-4000-8000-000000000001";

/** Builds reads over a fake fetch that records each request and answers with the given response. */
function readsAnswering(response: () => Response, configuredUrl = "https://vps-manager.example.com") {
    const requests: Request[] = [];
    const reads = createHttpVpsManagerReads({
        configuredUrl,
        accessToken: async () => "admin-access-token",
        fetch: async (input) => {
            requests.push(input as Request);
            return response();
        },
    });
    return { reads, requests };
}

test("API2: reads send the admin's token as bearer and refresh=true when asked", async () => {
    const body = { providerId: "provider-a", asOf: "2026-12-01T00:00:00.000Z", complete: true, listedCount: 0, items: [] };
    const { reads, requests } = readsAnswering(() => Response.json(body));

    assert.deepEqual(await reads.listVps("provider-a", true, new AbortController().signal), body);
    assert.equal(requests[0].headers.get("authorization"), "Bearer admin-access-token");
    assert.equal(requests[0].url, "https://vps-manager.example.com/v1/providers/provider-a/vps?refresh=true");
});

test("API9: a problem response becomes an error with its closed code, fixed title and request id, and any other failure names only its status", async () => {
    const problem = { type: "tag:x", title: "Vendor unavailable", status: 502, code: "vendor_unavailable", retryable: true, requestId: REQUEST_ID, providerId: "provider-a", detail: "secret vendor text" };
    const failing = readsAnswering(() => Response.json(problem, { status: 502, headers: { "content-type": "application/problem+json" } }));
    const proxy = readsAnswering(() => new Response("<html>Bad gateway</html>", { status: 502 }));

    await assert.rejects(failing.reads.listVps("provider-a", false, new AbortController().signal), (error: VpsManagerError) => {
        assert.equal(error.code, "vendor_unavailable");
        assert.equal(error.message, `Vendor unavailable (vendor_unavailable, request ${REQUEST_ID})`);
        return true;
    });
    await assert.rejects(proxy.reads.listVps("provider-a", false, new AbortController().signal), { code: "server_error", message: "The VPS Manager answered HTTP 502." });
});

test("API2: the manager URL must be a bare HTTPS origin; an invalid one fails each read instead of the page", async () => {
    assert.equal(vpsManagerBaseUrl(undefined), DEFAULT_VPS_MANAGER_URL);
    assert.equal(vpsManagerBaseUrl("https://vps-manager.example.com/"), "https://vps-manager.example.com");
    assert.equal(vpsManagerBaseUrl("http://vps-manager.example.com"), null);
    assert.equal(vpsManagerBaseUrl("http://localhost:8080", "production"), null);
    assert.equal(vpsManagerBaseUrl("http://localhost:8080", "development"), "http://localhost:8080");

    const { reads, requests } = readsAnswering(() => Response.json({}), "not a url");
    await assert.rejects(reads.listProviders(new AbortController().signal), { code: "not_configured" });
    assert.equal(requests.length, 0);
});
