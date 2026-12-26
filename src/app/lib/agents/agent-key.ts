import { createHash, randomBytes } from "node:crypto";

// The one format of agent keys, authorization codes, access tokens and refresh tokens (docs/agent-access.md), the same shape as the VPS Manager's `vpsm_` keys.
const AGENT_KEY_PREFIX = "bcweb_";
const AGENT_KEY_BYTES = 32;
const AGENT_KEY_PATTERN = new RegExp(`^${AGENT_KEY_PREFIX}[A-Za-z0-9_-]{43}$`, "u");

/** A fresh 256-bit random secret in that format; the caller hands it out once and stores only its hash. */
export function newAgentKey(): string {
    return `${AGENT_KEY_PREFIX}${randomBytes(AGENT_KEY_BYTES).toString("base64url")}`;
}

/** Lowercase hex SHA-256 of a secret in that format, or null for anything else so it never reaches the database.
 * Secrets are matched by this digest, so lookup timing reveals nothing about them. */
export function agentKeySha256(token: string): string | null {
    if (!AGENT_KEY_PATTERN.test(token)) return null;
    return createHash("sha256").update(token).digest("hex");
}
