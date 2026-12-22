import { readBoundedBytes, RequestTooLargeError } from "../edge-http.ts";
import { configurationInvalid, hasMinimumLength } from "./configuration.ts";
import { GatewayError, type UpstreamFailure } from "./http.ts";
import { isDiscordSnowflake } from "./formats.ts";
import { DISCORD_GUILD_ID } from "./policy.ts";

const DISCORD_API = "https://discord.com/api/v10";
const DISCORD_AUTHORIZE = "https://discord.com/oauth2/authorize";
const DISCORD_TOKEN = `${DISCORD_API}/oauth2/token`;
const DISCORD_OAUTH_SCOPES = "identify guilds.members.read";
/** The production website's OAuth callback, used when no redirect URI is configured. */
const DEFAULT_DISCORD_REDIRECT_URI = "https://bannerlordcoop.com/nightly/callback";
/** Hosts that may receive the OAuth callback over plain http, for a local stack. */
const LOOPBACK_HOSTS = Object.freeze(["localhost", "127.0.0.1"]);
const DISCORD_USER_AGENT = "DiscordBot (https://bannerlordcoop.com, 1)";
/** Shortest plausible OAuth client secret; Discord issues 32 characters. */
const MINIMUM_CLIENT_SECRET_LENGTH = 32;
/** Shortest plausible bot token; Discord's are well over 50 characters. */
const MINIMUM_BOT_TOKEN_LENGTH = 50;
/**
 * Longest a Discord call (request and body) may take. A timeout is an unexpected `500 internal_error`, which the
 * installer retries; no database connection is held meanwhile, so a slow Discord cannot starve the pool.
 */
const DISCORD_TIMEOUT_MS = 8_000;
/** Discord's JSON error codes for a user who is not in the guild (Unknown Member) or no longer exists (Unknown User). */
const ABSENT_MEMBER_CODES: readonly unknown[] = Object.freeze([10007, 10013]);
/** Largest OAuth token-exchange body read from Discord. */
const MAXIMUM_TOKEN_RESPONSE_BYTES = 16 * 1024;
/** Largest user or guild-member body read from Discord's REST API. */
const MAXIMUM_MEMBER_RESPONSE_BYTES = 64 * 1024;

export type DiscordUser = { id: string; username: string };
export type DiscordMember = { roles: string[]; user?: DiscordUser };
export type DiscordCredentials = {
    clientId: string;
    clientSecret: string;
    botToken: string;
    /** The website's OAuth callback registered with Discord; defaults to the production callback. */
    redirectUri?: string;
};

/** A successful token exchange carrying the gateway's scopes. */
type BearerToken = { token_type: "Bearer"; access_token: string; scope: string };

/** A Discord response together with its bounded, strictly decoded body. */
type DiscordReply = { response: Response; text: string };

/** A Discord request before the shared transport adds the user agent and the timeout. */
type DiscordRequest = { method?: string; headers: Record<string, string>; body?: URLSearchParams; redirect?: RequestRedirect };

/** The Discord calls the gateway makes: OAuth for the signed-in user and the bot's member lookup. */
export interface DiscordApi {
    authorizeUrl(state: string): string;
    exchangeCode(code: string): Promise<string>;
    currentUser(accessToken: string): Promise<DiscordUser>;
    currentMember(accessToken: string): Promise<DiscordMember>;
    currentMemberIfPresent(accessToken: string): Promise<DiscordMember | null>;
    botGuildMember(userId: string): Promise<DiscordMember | null>;
}

/**
 * Refuses implausible Discord credentials at boot: a non-snowflake client ID, a short secret or bot token, or a
 * redirect URI Discord would not match. The error names the `discord.<field>` setting, never its value.
 */
export function assertDiscordCredentials(credentials: DiscordCredentials): void {
    if (!isDiscordSnowflake(credentials.clientId)) throw configurationInvalid("discord.clientId");
    if (!hasMinimumLength(credentials.clientSecret, MINIMUM_CLIENT_SECRET_LENGTH)) {
        throw configurationInvalid("discord.clientSecret");
    }
    assertBotToken(credentials.botToken);
    if (credentials.redirectUri === undefined) return;
    if (!isAllowedDiscordRedirectUri(credentials.redirectUri)) throw configurationInvalid("discord.redirectUri");
}

/** Refuses a missing or implausibly short bot token at boot. */
function assertBotToken(botToken: unknown): void {
    if (!hasMinimumLength(botToken, MINIMUM_BOT_TOKEN_LENGTH)) throw configurationInvalid("discord.botToken");
}

/** Creates the Discord client over an injected fetch, mapping upstream failures to gateway errors. */
export function createDiscordApi(credentials: DiscordCredentials, fetchImplementation: typeof fetch): DiscordApi {
    return new DiscordHttpApi(credentials, fetchImplementation);
}

/**
 * Creates the bot's guild-member lookup alone, for a gateway without Discord OAuth; it needs only the bot token.
 * Only Discord's Unknown Member or Unknown User is null: any other 404, like a guild the bot was removed from, and a
 * malformed reply, JSON `null` included, are gateway errors.
 */
export function createBotGuildMemberLookup(botToken: string, fetchImplementation: typeof fetch): DiscordApi["botGuildMember"] {
    assertBotToken(botToken);
    const rest = new DiscordRest(fetchImplementation);
    return (userId) => rest.memberIfPresent(botMemberPath(userId), `Bot ${botToken}`, isUnknownMember);
}

/** Reads Discord's public user profile with the bot credential. */
export async function readDiscordBotUser(userId: string, botToken: string, fetchImplementation: typeof fetch, signal: AbortSignal) {
    if (!isDiscordSnowflake(userId)) return null;
    const reply = await sendDiscord(
        fetchImplementation, `${DISCORD_API}/users/${userId}`, { headers: { authorization: `Bot ${botToken}` }, redirect: "error" },
        MAXIMUM_MEMBER_RESPONSE_BYTES, signal,
    );
    if (reply.response.status === 404) return null;
    const user = parseMemberReply(reply);
    if (!hasSnowflakeId(user) || user.id !== userId) throw new GatewayError(502, "discord_response_invalid");
    return user as { id: string; username?: unknown; global_name?: unknown };
}

// Talks to Discord's REST API with the application's credentials and the DiscordBot user agent.
class DiscordHttpApi implements DiscordApi {
    private readonly redirectUri: string;
    private readonly rest: DiscordRest;

    constructor(private readonly credentials: DiscordCredentials, fetchImplementation: typeof fetch) {
        this.redirectUri = credentials.redirectUri ?? DEFAULT_DISCORD_REDIRECT_URI;
        this.rest = new DiscordRest(fetchImplementation);
    }

    /** Builds the consent URL for the website's configured callback and the gateway's scopes. */
    authorizeUrl(state: string): string {
        const url = new URL(DISCORD_AUTHORIZE);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", this.credentials.clientId);
        url.searchParams.set("scope", DISCORD_OAUTH_SCOPES);
        url.searchParams.set("state", state);
        url.searchParams.set("redirect_uri", this.redirectUri);
        url.searchParams.set("prompt", "consent");
        return url.toString();
    }

    /** Exchanges an authorization code for a user access token; the refresh token is discarded. */
    async exchangeCode(code: string): Promise<string> {
        const form = new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: this.redirectUri,
            client_id: this.credentials.clientId,
            client_secret: this.credentials.clientSecret,
        });
        const { response, text } = await this.rest.send(DISCORD_TOKEN, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: form,
        }, MAXIMUM_TOKEN_RESPONSE_BYTES);
        if (!response.ok) throw new GatewayError(502, "discord_authorization_failed", discordFailure(response, text));
        const token = parseJson(text);
        if (!isBearerWithRequiredScopes(token)) throw new GatewayError(502, "discord_response_invalid");
        return token.access_token;
    }

    /** Reads the signed-in user, requiring a snowflake ID. */
    async currentUser(accessToken: string): Promise<DiscordUser> {
        const user = await this.userGet("/users/@me", accessToken);
        if (!hasSnowflakeId(user)) throw new GatewayError(502, "discord_response_invalid");
        return { id: user.id, username: typeof user.username === "string" ? user.username : "" };
    }

    /** Reads the signed-in user's guild membership; not being in the guild is `403 discord_membership_required`. */
    async currentMember(accessToken: string): Promise<DiscordMember> {
        return requireRoles(await this.userGet(this.memberPath(), accessToken));
    }

    /** Reads the signed-in user's guild membership, or null when they are not in the guild. */
    async currentMemberIfPresent(accessToken: string): Promise<DiscordMember | null> {
        return this.rest.memberIfPresent(this.memberPath(), `Bearer ${accessToken}`, isNotFoundOrNull);
    }

    /** Looks up any guild member with the bot token, or null when they are not in the guild. */
    async botGuildMember(userId: string): Promise<DiscordMember | null> {
        return this.rest.memberIfPresent(botMemberPath(userId), `Bot ${this.credentials.botToken}`, isNotFoundOrNull);
    }

    /** The current-user guild-member path for the Bannerlord Coop guild. */
    private memberPath(): string {
        return `/users/@me/guilds/${DISCORD_GUILD_ID}/member`;
    }

    /** GETs a user-token endpoint; every failure, a 404 included, is a gateway error. */
    private async userGet(path: string, accessToken: string): Promise<unknown> {
        return parseMemberReply(await this.rest.get(path, `Bearer ${accessToken}`));
    }
}

/** Whether a Discord reply says the user is not in the guild. */
type AbsenceRule = (reply: DiscordReply) => boolean;

/** V1's rule: any 404 is an absent member, and so is a successful reply holding JSON `null`. */
function isNotFoundOrNull({ response, text }: DiscordReply): boolean {
    if (response.status === 404) return true;
    return response.ok && parseJson(text) === null;
}

/** The strict rule: only a 404 with one of `ABSENT_MEMBER_CODES`, not Unknown Guild (10004) or a 404 without a code. */
function isUnknownMember({ response, text }: DiscordReply): boolean {
    return response.status === 404 && ABSENT_MEMBER_CODES.includes(discordFailure(response, text).upstream_code);
}

/** The bot's path for one member of the Bannerlord Coop guild. */
function botMemberPath(userId: string): string {
    return `/guilds/${DISCORD_GUILD_ID}/members/${userId}`;
}

// Sends requests to Discord over one injected fetch, each bounded by the timeout; callers bring their own authorization.
class DiscordRest {
    constructor(private readonly fetchImplementation: typeof fetch) {}

    /** Reads a guild member, or null when `isAbsent` says they are not in the guild; other failures are gateway errors. */
    async memberIfPresent(path: string, authorization: string, isAbsent: AbsenceRule): Promise<DiscordMember | null> {
        const reply = await this.get(path, authorization);
        if (isAbsent(reply)) return null;
        return requireRoles(parseMemberReply(reply));
    }

    /** Sends an authorized REST GET bounded to a user or member body. */
    get(path: string, authorization: string): Promise<DiscordReply> {
        return this.send(`${DISCORD_API}${path}`, { headers: { authorization } }, MAXIMUM_MEMBER_RESPONSE_BYTES);
    }

    /** Sends one Discord request with the user agent and the timeout, then reads its bounded, strict-UTF-8 body. */
    send(url: string, request: DiscordRequest, maximumBytes: number): Promise<DiscordReply> {
        return sendDiscord(this.fetchImplementation, url, request, maximumBytes, AbortSignal.timeout(DISCORD_TIMEOUT_MS));
    }
}

/** Sends one Discord request with the user agent, then reads its bounded, strict-UTF-8 body. */
async function sendDiscord(fetchImplementation: typeof fetch, url: string, request: DiscordRequest, maximumBytes: number, signal: AbortSignal): Promise<DiscordReply> {
    const response = await fetchImplementation(url, {
        ...request,
        headers: { ...request.headers, "user-agent": DISCORD_USER_AGENT },
        signal,
    });
    return { response, text: await readDiscordText(response, maximumBytes) };
}

/**
 * Whether a redirect URI is an absolute https URL, or http on a loopback host, with no credentials, fragment or
 * whitespace; it is sent verbatim, so it must match Discord's registered redirect exactly.
 */
function isAllowedDiscordRedirectUri(value: unknown): boolean {
    if (typeof value !== "string" || /\s|#/.test(value)) return false;
    const url = parseAbsoluteUrl(value);
    if (url === null || url.username !== "" || url.password !== "") return false;
    if (url.protocol === "https:") return url.hostname !== "";
    return url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);
}

/** Parses an absolute URL, or null when the value is relative or malformed. */
function parseAbsoluteUrl(value: string): URL | null {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

/** Parses a successful user or member reply; a failed one is `discord_membership_required` with Discord's codes. */
function parseMemberReply({ response, text }: DiscordReply): unknown {
    if (response.ok) return parseJson(text);
    throw new GatewayError(membershipFailureStatus(response), "discord_membership_required", discordFailure(response, text));
}

/** A 404 means the user is not a guild member (`403`); any other Discord failure is upstream (`502`). */
function membershipFailureStatus(response: Response): number {
    if (response.status === 404) return 403;
    return 502;
}

/**
 * Reads a bounded Discord body as strict UTF-8: oversized is `502 discord_response_too_large`, undecodable
 * `502 discord_response_invalid`, and a network fault or timeout mid-body propagates as an unexpected error.
 */
async function readDiscordText(response: Response, maximumBytes: number): Promise<string> {
    const bytes = await readBoundedBytes(response, maximumBytes).catch(rethrowTooLargeAsDiscordResponseTooLarge);
    return decodeStrictUtf8(bytes);
}

/** Maps an over-limit Discord body to `502 discord_response_too_large` and rethrows anything else unchanged. */
function rethrowTooLargeAsDiscordResponseTooLarge(error: unknown): never {
    if (error instanceof RequestTooLargeError) throw new GatewayError(502, "discord_response_too_large");
    throw error;
}

/** Decodes a Discord body as strict UTF-8, treating invalid bytes as an invalid upstream response. */
function decodeStrictUtf8(bytes: Uint8Array): string {
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        throw new GatewayError(502, "discord_response_invalid");
    }
}

/** Extracts Discord's HTTP status and numeric JSON error code (e.g. 40333, 10007) from a failed response body. */
function discordFailure(response: Response, text: string): UpstreamFailure {
    try {
        const code = (JSON.parse(text) as { code?: unknown }).code;
        if (Number.isSafeInteger(code)) return { upstream_status: response.status, upstream_code: code as number };
    } catch {
        // Non-JSON bodies (e.g. Cloudflare error pages) carry only the status.
    }
    return { upstream_status: response.status };
}

/** Whether a token-exchange payload is a Bearer token granted every scope the gateway asks for. */
function isBearerWithRequiredScopes(value: unknown): value is BearerToken {
    if (typeof value !== "object" || value === null) return false;
    const { token_type: tokenType, access_token: accessToken, scope } = value as Record<string, unknown>;
    return tokenType === "Bearer" && typeof accessToken === "string" && typeof scope === "string" && hasRequiredScopes(scope);
}

/** Whether a granted scope string includes every scope the gateway asks for. */
function hasRequiredScopes(granted: string): boolean {
    const scopes = granted.split(" ");
    return DISCORD_OAUTH_SCOPES.split(" ").every((scope) => scopes.includes(scope));
}

/** Whether a parsed `/users/@me` body is an object whose `id` is a Discord snowflake. */
function hasSnowflakeId(user: unknown): user is { id: string; username?: unknown } {
    return typeof user === "object" && user !== null && isDiscordSnowflake((user as { id?: unknown }).id);
}

/** Rejects a member payload that is not an object with a roles array. */
function requireRoles(member: unknown): DiscordMember {
    if (typeof member !== "object" || member === null || !Array.isArray((member as DiscordMember).roles)) {
        throw new GatewayError(502, "discord_response_invalid");
    }
    return member as DiscordMember;
}

/** Parses a Discord success body, treating malformed JSON as an invalid upstream response. */
function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        throw new GatewayError(502, "discord_response_invalid");
    }
}
