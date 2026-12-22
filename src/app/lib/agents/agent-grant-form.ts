import { z } from "zod";
import { MICROCENTS_PER_USD } from "../../../../supabase/functions/_shared/vps-manager-money";
import type { AgentGrant } from "./agent-access";
import { AGENT_SCOPES, MAX_AGENT_KEY_DAYS, MAX_AGENT_NAME_LENGTH, MAX_AGENT_SPEND_USD } from "./agent-scopes";

const grantForm = z.object({
    name: z.string().trim().min(1).max(MAX_AGENT_NAME_LENGTH),
    scopes: z.array(z.enum(AGENT_SCOPES)).min(1),
    expiresInDays: z.coerce.number().int().min(1).max(MAX_AGENT_KEY_DAYS),
    spendLimitUsd: z.coerce.number().int().min(0).max(MAX_AGENT_SPEND_USD),
}).refine(({ scopes, spendLimitUsd }) => {
    const canOrder = scopes.includes("vps.order");
    const hasLimit = spendLimitUsd > 0;
    return canOrder === hasLimit;
});

export const INVALID_GRANT_MESSAGE = "Check the name, scopes, expiry and spend limit. An agent that orders needs a spend limit; one that only reads has none.";

/** Reads what an administrator allows an agent from `AgentGrantFields`; null when it breaks a limit. */
export function parseAgentGrant(form: FormData): AgentGrant | null {
    const { success, data } = grantForm.safeParse({
        name: form.get("name"), scopes: form.getAll("scopes"), expiresInDays: form.get("expiresInDays"), spendLimitUsd: form.get("spendLimitUsd") ?? 0,
    });
    if (!success) return null;
    const { spendLimitUsd, ...grant } = data;
    return { ...grant, spendLimitMicrocents: spendLimitUsd * MICROCENTS_PER_USD };
}
