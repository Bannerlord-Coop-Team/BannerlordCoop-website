import type { GatewayContext } from "./context.ts";
import {
    approveDevice,
    bindDeviceOAuthState,
    consumeDeviceOAuthState,
    findLiveDeviceByUserCode,
    parkAwaitingSponsor,
} from "./device.ts";
import type { DiscordUser } from "./discord.ts";
import { existingSeat, requireProof } from "./eligibility.ts";
import { lockSubjects, recordProof, retry, type Subjects, subjects } from "./sponsor-pool.ts";
import { directProof } from "../nightly-v2/seats.ts";
import { isDiscordSnowflake, isWellFormedOAuthCallback, normalizeUserCode, USER_CODE_PATTERN } from "./formats.ts";
import { storeSupporterGrant } from "./grants.ts";
import { GatewayError, json } from "./http.ts";
import { qualifiesForNightly } from "./policy.ts";
import { randomToken, sha256 } from "./tokens.ts";

/** What the sponsor-code form tells the friend: whether a previous sponsor's seat was just revoked. */
type SponsorCodeNotice = { previousSponsorRevoked: boolean };

/** Start Discord OAuth only for a live installer device. */
export async function startOAuth(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    if (body.purpose !== "device") throw new GatewayError(400, "invalid_request");
    const userCode = typeof body.user_code === "string" ? normalizeUserCode(body.user_code) : "";
    if (!USER_CODE_PATTERN.test(userCode)) throw new GatewayError(400, "invalid_code");
    const deviceId = await findLiveDeviceByUserCode(context.db, userCode, context.now());
    if (deviceId === null) throw new GatewayError(400, "expired");
    const state = randomToken(context.random);
    await bindDeviceOAuthState(context.db, deviceId, await sha256(state));
    return json({ authorize_url: context.discord.authorizeUrl(state) });
}

/** Consume the device state before contacting Discord. */
export async function completeOAuth(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    if (!isWellFormedOAuthCallback(body)) throw new GatewayError(400, "invalid_request");
    const deviceId = await consumeDeviceOAuthState(context.db, await sha256(body.state), context.now());
    if (deviceId === null) throw new GatewayError(400, "expired");
    return completeDeviceLogin(context, deviceId, body.code);
}

/** Approves a direct member or a still-sponsored friend, otherwise parks the device awaiting a sponsor code. */
async function completeDeviceLogin(context: GatewayContext, deviceId: string, code: string): Promise<Response> {
    const accessToken = await context.discord.exchangeCode(code);
    const user = await context.discord.currentUser(accessToken);
    const member = await subjects(context.db, user.id);
    const funding = await loginFunding(context, member, accessToken);
    if (funding === "funded") {
        await context.db.transaction(async (tx) => {
            await lockSubjects(tx, member);
            const now = context.now();
            await storeSupporterGrant(tx, user.id, now);
            await approveDevice(tx, deviceId, user.id, user.id, now);
            await recordProof(tx, deviceId, directProof(user.id));
        });
        return json({ outcome: "approved" });
    }
    const { checked, revoked } = await existingSeat(context, member);
    if (!checked) {
        if (funding === "unavailable") retry();
        return awaitSponsorCode(context, deviceId, user, { previousSponsorRevoked: revoked });
    }
    await context.db.transaction(async (tx) => {
        await requireProof(tx, checked);
        const id = checked.proof.sponsor;
        await approveDevice(tx, deviceId, user.id, isDiscordSnowflake(id) ? id : null, context.now());
        await recordProof(tx, deviceId, checked.proof);
    });
    return json({ outcome: "sponsored-approved" });
}

/** A live OAuth role or a linked payment can qualify the signed-in Discord identity. */
async function loginFunding(context: GatewayContext, ids: Subjects, accessToken: string) {
    const paid = ids.account ? await context.checkWebsite(ids.account) : "unfunded";
    if (paid === "funded") return paid;
    try {
        return qualifiesForNightly(await context.discord.currentMemberIfPresent(accessToken)) ? "funded" : paid;
    } catch (error) {
        // Unknown Guild on /users/@me can mean the user cannot see the guild. Ask the bot
        // about the authenticated Discord user before treating this as a guild outage.
        if (!(error instanceof GatewayError) || error.upstream?.upstream_status !== 404 ||
            error.upstream.upstream_code !== 10004 || !ids.discord) throw error;
        const roles = await context.checkDiscord(ids.discord);
        return roles === "unfunded" ? paid : roles;
    }
}

/** Parks the device for the signed-in user and tells the website to show the sponsor-code form. */
async function awaitSponsorCode(
    context: GatewayContext,
    deviceId: string,
    user: DiscordUser,
    { previousSponsorRevoked }: SponsorCodeNotice,
): Promise<Response> {
    await parkAwaitingSponsor(context.db, deviceId, user.id);
    return json({
        outcome: "needs-sponsor",
        device_id: deviceId,
        username: user.username,
        previous_sponsor_revoked: previousSponsorRevoked,
    });
}
