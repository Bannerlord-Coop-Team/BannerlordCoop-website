import { readDiscordBotUser } from "./nightly/discord.ts";
import { isDiscordSnowflake } from "./nightly/formats.ts";
import { GatewayError } from "./nightly/http.ts";
import { websiteAccountId } from "./website-account-labels.ts";

export const REGION_REQUEST_DISCORD_RPC = "admin_region_request_discord";
const DISCORD_LOOKUP_BUDGET_MS = 4_000;
const DISCORD_LOOKUP_CONCURRENCY = 4;
const DISCORD_CACHE_SIZE = 1_000;
const DISCORD_PROFILE_TTL_MS = 10 * 60_000;
const DISCORD_MISS_TTL_MS = 30_000;

type DiscordIdentity = { id: string; username: string | null; displayName: string | null };
type CachedProfile = { expiresAt: number; profile: Promise<DiscordIdentity | null> };
type RegionRequester = {
    requesterDiscord: DiscordIdentity | null;
    requesterWebsiteEmail: string | null;
    requesterConfirmedEmail: string | null;
};

/** Lookup runs on the Edge after the admin check, using only principals returned by the control plane. */
export function createRegionRequesterReader(
    readStored: (params: { p_principals: string[] }) => Promise<unknown>,
    fetchImplementation: typeof fetch,
    botToken?: string,
) {
    const cache = new Map<string, CachedProfile>();
    let rateLimitedUntil = 0;

    function readBotProfile(id: string, signal: AbortSignal) {
        const now = Date.now();
        const cached = cache.get(id);
        if (cached && cached.expiresAt > now) return cached.profile;
        if (!botToken || signal.aborted || now < rateLimitedUntil) return null;

        cache.delete(id);
        const entry: CachedProfile = {
            expiresAt: now + DISCORD_LOOKUP_BUDGET_MS,
            profile: readDiscordBotUser(id, botToken, fetchImplementation, signal)
                .then(user => user && discordIdentity(id, user.username, user.global_name))
                .catch(error => {
                    if (error instanceof GatewayError && error.upstream?.upstream_status === 429) {
                        rateLimitedUntil = Date.now() + DISCORD_MISS_TTL_MS;
                    }
                    return null;
                })
                .then(profile => {
                    entry.expiresAt = Date.now() + (profile?.username ? DISCORD_PROFILE_TTL_MS : DISCORD_MISS_TTL_MS);
                    return profile;
                }),
        };
        if (cache.size >= DISCORD_CACHE_SIZE) {
            const oldest = cache.keys().next();
            if (!oldest.done) cache.delete(oldest.value);
        }
        cache.set(id, entry);
        return entry.profile;
    }

    return async (principals: readonly string[]) => {
        const requested = new Set(principals.filter(id => websiteAccountId(id) || isDiscordSnowflake(id)));
        const stored = requested.size === 0 ? [] : await readStored({ p_principals: [...requested] }).catch(() => []);
        const requesters = new Map<string, RegionRequester>();
        if (Array.isArray(stored)) {
            for (const row of stored) {
                if (row && requested.has(row.principal)) {
                    const id = isDiscordSnowflake(row.discord_user_id) ? row.discord_user_id : row.principal;
                    requesters.set(row.principal, {
                        requesterDiscord: isDiscordSnowflake(id) ? discordIdentity(id, row.username, row.display_name) : null,
                        requesterWebsiteEmail: websiteAccountId(row.principal) ? boundedLabel(row.website_email, 254) : null,
                        requesterConfirmedEmail: boundedLabel(row.confirmed_website_email, 254),
                    });
                }
            }
        }
        for (const id of requested) {
            if (isDiscordSnowflake(id) && !requesters.has(id)) {
                requesters.set(id, {
                    requesterDiscord: discordIdentity(id, null, null),
                    requesterWebsiteEmail: null,
                    requesterConfirmedEmail: null,
                });
            }
        }
        if (!botToken) return requesters;

        const identities = [...requesters.values()].flatMap(({ requesterDiscord }) => requesterDiscord ? [requesterDiscord] : []);
        const byId = new Map(identities.filter(identity => identity.username).map(identity => [identity.id, identity]));
        const missing = [...new Set(identities.map(identity => identity.id))].filter(id => !byId.has(id));
        const signal = AbortSignal.timeout(DISCORD_LOOKUP_BUDGET_MS);
        for (let offset = 0; offset < missing.length; offset += DISCORD_LOOKUP_CONCURRENCY) {
            const batch = missing.slice(offset, offset + DISCORD_LOOKUP_CONCURRENCY);
            const profiles = await Promise.all(batch.map(id => readBotProfile(id, signal)));
            for (const profile of profiles) {
                if (profile?.username) byId.set(profile.id, profile);
            }
        }
        for (const requester of requesters.values()) {
            const identity = requester.requesterDiscord;
            if (!identity || identity.username) continue;
            const resolved = byId.get(identity.id);
            if (resolved) requester.requesterDiscord = { ...resolved, displayName: identity.displayName ?? resolved.displayName };
        }
        return requesters;
    };
}

function discordIdentity(id: string, username: unknown, displayName: unknown): DiscordIdentity {
    return {
        id,
        username: boundedLabel(typeof username === "string" ? username.trim().replace(/#0$/u, "") : username, 80),
        displayName: boundedLabel(displayName, 80),
    };
}

function boundedLabel(value: unknown, maximumLength: number) {
    if (typeof value !== "string") return null;
    const label = value.trim();
    return label && label.length <= maximumLength && !/[\p{Cc}\p{Cf}]/u.test(label) ? label : null;
}
