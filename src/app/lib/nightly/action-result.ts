import type { RedirectPlan } from "./redirect-plan";

// What the nightly server actions of v1 (flows.ts) and v2 (v2-flows.ts) return, and the form states both share.

/** A server action's redirect: set the plan's cookies, then send the browser to its location. */
export type ActionRedirect = { redirect: RedirectPlan };
/** What a server action carries out: re-render its form with a state, or follow a redirect plan. */
export type ActionResult<State> = { state: State } | ActionRedirect;

/** Form state of the sponsor-code claim form. */
export type ClaimFormState = { error: string | null };
/** Form state of the create-code form; the code is shown once. */
export type CreateCodeState = { code: string | null; error: string | null };
/** Form state of a remove-seat form. */
export type RemoveSeatState = { error: string | null };
