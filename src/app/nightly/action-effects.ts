import "server-only";
import { sameOriginSubmission } from "@/app/lib/auth/same-origin";
import type { ActionResult } from "@/app/lib/nightly/action-result";
import { applyPlanCookies } from "@/app/lib/nightly/redirect-plan";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

/** Whether the current server-action post came from this site, judged on the host it was served on. */
export async function submittedFromThisSite(): Promise<boolean> {
    return sameOriginSubmission(await headers());
}

/** Carries out a flow's decision: returns the form state, or sets the plan's cookies and redirects. */
export async function carryOut<State>(result: ActionResult<State>): Promise<State> {
    if ("state" in result) return result.state;
    const plan = result.redirect;
    applyPlanCookies(await cookies(), plan.cookies);
    redirect(plan.location);
}
