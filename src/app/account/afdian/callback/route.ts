import { getSupabaseServerClient } from "@/app/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";
import { boundedJson, record } from "../../../../../supabase/functions/_shared/membership";

/** Edge error codes the account page explains; every other failure shows the generic Afdian error. */
const OUTCOMES: Record<string, string> = { expired: "expired", afdian_account_in_use: "in_use" };

/** Maps a failed afdian-link call to an account-page outcome using only its fixed error code. */
async function failureOutcome(error: unknown): Promise<string> {
    if (typeof error !== "object" || error === null || !("context" in error) || !(error.context instanceof Response)) return "error";
    try {
        const body = await boundedJson(error.context.clone(), 4096);
        return record(body) && typeof body.error === "string" && Object.hasOwn(OUTCOMES, body.error) ? OUTCOMES[body.error] : "error";
    } catch { return "error"; }
}

/** Relays Afdian's `code` and `state` to afdian-link as the signed-in account, then returns to the account page. */
export async function GET(request: NextRequest) {
    let outcome = "error";
    const code = request.nextUrl.searchParams.get("code");
    const state = request.nextUrl.searchParams.get("state");
    try {
        if (!code || code.length > 4096 || !state || !/^[a-f0-9]{64}$/u.test(state)) throw new Error("Missing authorization");
        const supabase = await getSupabaseServerClient();
        const { data: { user } } = await supabase.auth.getUser();
        const { data: { session } } = await supabase.auth.getSession();
        if (!user || !session || session.user.id !== user.id) throw new Error("Account changed");
        const { data, error } = await supabase.functions.invoke("afdian-link", {
            headers: { Authorization: `Bearer ${session.access_token}` }, body: { operation: "complete", code, state }, timeout: 10_000,
        });
        outcome = !error && data?.linked === true ? "linked" : await failureOutcome(error);
    } catch { /* Never expose provider responses, codes or account identifiers. */ }
    const response = NextResponse.redirect(new URL(`/account?afdian=${outcome}`, request.url), 303);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
}
