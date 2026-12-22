// Limits on the keys administrators issue; `website_agents` checks the same values in SQL.

/** What a key may do: read VPS data, or place orders within its spend limit. */
export const AGENT_SCOPES = ["vps.read", "vps.order"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];
export const MAX_AGENT_NAME_LENGTH = 100;
export const MAX_AGENT_KEY_DAYS = 90;
export const MAX_AGENT_SPEND_USD = 1000;
