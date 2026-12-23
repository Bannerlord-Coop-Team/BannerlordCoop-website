import { WEBSITE_KEY_HEADER } from "../../../../supabase/functions/_shared/nightly/formats";
import { AuthSessionMissingError } from "@supabase/supabase-js";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn(), headers: new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (location: string) => { throw new Error(`redirect:${location}`); } }));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers, cookies: vi.fn() }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mocks.getUser, getSession: mocks.getSession } }) }));

import { V2Activation } from "@/app/components/nightly/V2Activation";
import { approveInstaller } from "./activate/actions";
import V2ActivatePage from "./activate/page";

const CODE = "ABCD-EF23";
const LOGIN = `redirect:/login?${new URLSearchParams({ next: `/nightly/v2/activate?code=${CODE}` })}`;
const functionCall = vi.fn();

beforeEach(() => {
    vi.stubEnv("NIGHTLY_V2_FUNCTION_URL", "https://project.supabase.co/functions/v1/nightly-gateway-v2");
    vi.stubEnv("NIGHTLY_WEBSITE_KEY", "website-key");
    vi.stubGlobal("fetch", functionCall.mockReset().mockImplementation(async () => Response.json({ outcome: "approved" })));
    mocks.headers = new Headers({ host: "bannerlordcoop.com", origin: "https://bannerlordcoop.com" });
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "user-token", user: { id: "user-1" } } }, error: null });
});

/** Opens the activate page for the test's code. */
const openPage = () => V2ActivatePage({ searchParams: Promise.resolve({ code: CODE }) });

/** Finds the approval panel in a rendered page. */
function findActivation(node: ReactNode): ReactElement<Parameters<typeof V2Activation>[0]> | undefined {
    if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
    if (node.type === V2Activation) return node as ReactElement<Parameters<typeof V2Activation>[0]>;
    return [node.props.children].flat().map(findActivation).find(Boolean);
}

it("sends a signed-out visitor to sign in, but not during an Auth outage", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    await expect(openPage()).rejects.toThrow(LOGIN);
    await expect(approveInstaller(CODE)).rejects.toThrow(LOGIN);

    const outage = new Error("Auth is down");
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: outage });
    await expect(openPage()).rejects.toBe(outage);
    expect(functionCall).not.toHaveBeenCalled();
});

it("approves only on an explicit click from this site, as the signed-in account", async () => {
    const panel = findActivation(await openPage());
    expect(panel?.props.userCode).toBe(CODE);
    expect(functionCall, "opening the page approves nothing").not.toHaveBeenCalled();

    mocks.headers.set("origin", "https://evil.example");
    expect(await panel!.props.approve(CODE)).toMatchObject({ kind: "confirm", error: expect.any(String) });
    expect(functionCall, "another site can't submit the approval").not.toHaveBeenCalled();

    mocks.headers.set("origin", "https://bannerlordcoop.com");
    await expect(panel!.props.approve(CODE)).rejects.toThrow("redirect:/nightly/approved");
    const [url, init] = functionCall.mock.calls[0]!;
    expect(url).toMatch(/\/v2\/device\/approve$/u);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer user-token");
    expect(new Headers(init.headers).get(WEBSITE_KEY_HEADER)).toBe("website-key");
});
