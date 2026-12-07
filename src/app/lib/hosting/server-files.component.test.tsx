import { afterEach, describe, expect, it, vi } from "vitest";
import { MyServersApiError, requestMyServersApi } from "./my-servers";
import { downloadMyServerLog, getMyServerLogParts, submitMyServerFile, type ServerLogDownloadMessages } from "./server-files";

vi.mock("./my-servers", async (importOriginal) => ({
    ...await importOriginal<typeof import("./my-servers")>(),
    // Supplies an isolated endpoint; no real hosting requests are made.
    myServersEndpoint: () => ({ endpoint: new URL("https://hosting.invalid/my-servers"), publishableKey: "test-key" }),
    requestMyServersApi: vi.fn(),
}));

const messages: ServerLogDownloadMessages = {
    notFound: "localized missing", tooLarge: "localized size", unavailable: "localized unavailable",
    incomplete: "localized incomplete", invalid: "localized invalid",
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.mocked(requestMyServersApi).mockReset(); });

const requestId = "11111111-1111-4111-8111-111111111111";
const saveImport = {
    action: "import-save" as const, serverId: requestId, expectedUpdatedAt: "2026-09-13T00:00:00.000Z",
    displayName: "Campaign", files: [{ basename: "Campaign.sav", base64: "YQ==" }, { basename: "Campaign.json", base64: "e30=" }],
};

it("honors Retry-After and resends the same save request ID and body", async () => {
    vi.useFakeTimers();
    const request = vi.mocked(requestMyServersApi);
    const job = { kind: "job", outcome: "enqueued", jobId: requestId, action: "import-save", state: "queued" };
    request.mockRejectedValueOnce(new MyServersApiError("busy", "Busy", true, undefined, true, "2", 503))
        .mockRejectedValueOnce(new MyServersApiError("busy", "Busy", true, undefined, true, "3", 503))
        .mockResolvedValueOnce(job);
    const outcome = submitMyServerFile("token", requestId, saveImport);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toEqual(job);
    expect(request.mock.calls).toHaveLength(3);
    for (const [token, options] of request.mock.calls) {
        expect(token).toBe("token");
        expect(options).toMatchObject({ method: "POST", requestId, body: JSON.stringify(saveImport) });
    }
});

it.each([
    ["Sat, 05 Dec 2026 20:00:06 GMT", "2026-12-05T20:00:00.500Z"],
    ["Saturday, 05-Dec-26 20:00:06 GMT", "2026-12-05T20:00:00.500Z"],
    ["Sat Dec  5 20:00:06 2026", "2026-12-05T20:00:00.500Z"],
    ["Sunday, 05-Dec-55 20:00:06 GMT", "2055-12-05T20:00:00.500Z"],
])("waits until the Retry-After HTTP-date %s in UTC", async (date, now) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    const request = vi.mocked(requestMyServersApi);
    const job = { kind: "job", outcome: "enqueued", jobId: requestId, action: "import-save", state: "queued" };
    request.mockRejectedValueOnce(new MyServersApiError("busy", "Busy", true, undefined, true, date, 503))
        .mockResolvedValueOnce(job);
    const outcome = submitMyServerFile("token", requestId, saveImport);
    await vi.advanceTimersByTimeAsync(5_499);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toEqual(job);
    expect(request).toHaveBeenCalledTimes(2);
});

it("leaves a Retry-After HTTP-date beyond the automatic retry window to the owner", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T20:00:00.000Z"));
    const request = vi.mocked(requestMyServersApi);
    const error = new MyServersApiError("busy", "Busy", true, undefined, true, "Sat, 05 Dec 2026 20:00:11 GMT", 503);
    request.mockRejectedValue(error);
    await expect(submitMyServerFile("token", requestId, saveImport)).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(1);
});

it.each([
    ["busy", 503, true, 4],
    ["busy", 503, false, 1],
    ["busy", 429, true, 1],
    ["control_plane_unavailable", 503, true, 1],
    ["payload_too_large", 413, false, 1],
])("limits retries for %s (%s), retryable=%s", async (code, status, retryable, attempts) => {
    vi.useFakeTimers();
    const request = vi.mocked(requestMyServersApi);
    const error = new MyServersApiError(code, "Upstream refusal", retryable, undefined, true, "2", status);
    request.mockRejectedValue(error);
    const outcome = expect(submitMyServerFile("token", requestId, saveImport)).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await outcome;
    expect(request).toHaveBeenCalledTimes(attempts);
});

it("falls back only for unsupported log inventory responses and validates the inventory", async () => {
    const request = vi.mocked(requestMyServersApi);
    request.mockRejectedValueOnce(new MyServersApiError("invalid_request", "Operation unsupported", false, undefined, true, null, 400))
        .mockRejectedValueOnce(new MyServersApiError("server_not_found", "Denied", false, undefined, true, null, 404))
        .mockResolvedValueOnce({ filenames: ["Coop_server.log.8"] })
        .mockResolvedValueOnce({ filenames: ["Coop_server.log.3", "Coop_server.log"] });
    await expect(getMyServerLogParts("token", requestId, messages)).resolves.toEqual([]);
    await expect(getMyServerLogParts("token", requestId, messages)).rejects.toThrow(messages.unavailable);
    await expect(getMyServerLogParts("token", requestId, messages)).rejects.toThrow(messages.invalid);
    await expect(getMyServerLogParts("token", requestId, messages)).resolves.toEqual(["Coop_server.log", "Coop_server.log.3"]);
});

// Matrix: each response failure preserves its detailed default and accepts injected diagnostics.
describe("log download diagnostics", () => {
    it.each([
        ["log_not_found", "notFound", "No .log file was found in this server's logs directory."],
        ["log_too_large", "tooLarge", "The latest log exceeds the 100 MiB download limit."],
        ["other", "unavailable", "The log could not be downloaded. The server may be unavailable; try again."],
    ] as const)("localizes %s without using upstream prose", async (code, key, english) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: { code, message: "upstream text" } }) }));
        await expect(downloadMyServerLog("token", "server-id")).rejects.toThrow(english);
        await expect(downloadMyServerLog("token", "server-id", messages)).rejects.toThrow(messages[key]);
    });

    it.each([
        ["invalid", "Invalid log download", "text/plain", 3],
        ["incomplete", "The log download was incomplete. Try again.", "application/octet-stream", 4],
    ] as const)("localizes %s while preserving transport checks", async (key, english, type, size) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
            ok: true,
            headers: new Headers({ "content-type": type, "content-length": "3", "content-disposition": 'attachment; filename="server.log"' }),
            blob: async () => ({ size }),
        }));
        await expect(downloadMyServerLog("token", "server-id")).rejects.toThrow(english);
        await expect(downloadMyServerLog("token", "server-id", messages)).rejects.toThrow(messages[key]);
    });

    it("preserves authenticated request and downloaded values", async () => {
        const blob = new Blob(["log"]);
        const fetch = vi.fn().mockResolvedValue({
            ok: true,
            headers: new Headers({ "content-type": "application/octet-stream", "content-length": "3", "content-disposition": 'attachment; filename="user.log"' }),
            blob: async () => blob,
        });
        vi.stubGlobal("fetch", fetch);
        await expect(downloadMyServerLog("token", "server-id", messages)).resolves.toEqual({ filename: "user.log", blob });
        expect(fetch).toHaveBeenCalledWith(new URL("https://hosting.invalid/my-servers?resource=download-server-log&serverId=server-id"), {
            headers: { authorization: "Bearer token", apikey: "test-key", accept: "application/octet-stream" }, cache: "no-store",
        });
    });
});
