// Limits on the agents administrators add; `website_agents` checks the same values in SQL.

/** What an agent may do: read VPS data, or place orders within its spend limit. */
export const AGENT_SCOPES = ["vps.read", "vps.order"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];
export const MAX_AGENT_NAME_LENGTH = 100;
export const MAX_AGENT_KEY_DAYS = 90;
export const MAX_AGENT_SPEND_USD = 1000;
