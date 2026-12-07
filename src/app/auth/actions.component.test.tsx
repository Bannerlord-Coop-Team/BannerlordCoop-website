import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyOtp: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({
    getSupabaseServerClient: async () => ({ auth: { verifyOtp: mocks.verifyOtp } }),
    createSupabaseServerClient: vi.fn(),
}));
vi.mock("@/app/admin/impersonation-actions", () => ({ stopImpersonation: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...await original<object>(),
    redirect: (url: string) => { throw new Error(`redirect:${url}`); },
}));
import { verifyEmailSignIn } from "./actions";

/** Submits the given fields to the action the way the sign-in steps' forms do. */
function submit(fields: Record<string, string>) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return verifyEmailSignIn({ error: null }, form);
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("email sign-in verification action", () => {
    it.each<{ proof: string; fields: Record<string, string>; params: object; next: string; destination: string }>([
        { proof: "email link", fields: { token_hash: " link-hash " }, params: { type: "email", token_hash: "link-hash" }, next: "/servers?tab=mine#details", destination: "/servers?tab=mine#details" },
        { proof: "typed code", fields: { email: " a@example.test ", code: "12345678" }, params: { type: "email", email: "a@example.test", token: "12345678" }, next: "//evil.test", destination: "/" },
        { proof: "typed code", fields: { email: "a@example.test", code: "12345678" }, params: { type: "email", email: "a@example.test", token: "12345678" }, next: "https://evil.test", destination: "/" },
    ])("verifies the $proof and redirects next $next only to the same-site path $destination", async ({ fields, params, next, destination }) => {
        mocks.verifyOtp.mockResolvedValue({ error: null });
        await expect(submit({ ...fields, next })).rejects.toMatchObject({ message: `redirect:${destination}` });
        expect(mocks.verifyOtp).toHaveBeenCalledExactlyOnceWith(params);
    });

    it.each([
        { failure: "Supabase's rejection", verify: async () => ({ error: { message: "Token has expired or is invalid" } }), error: "Token has expired or is invalid" },
        { failure: "a thrown error", verify: async () => { throw new Error("network down"); }, error: "" },
    ])("returns $failure as error $error without redirecting", async ({ verify, error }) => {
        mocks.verifyOtp.mockImplementation(verify);
        expect(await submit({ email: "a@example.test", code: "12345678", next: "/servers" })).toEqual({ error });
    });
});
