import { isRecord } from "../dto-validation.ts";
import { boundedJson } from "../membership.ts";
import type { NightlyRelease } from "./release.ts";

/** A sponsor-only Afdian post, in the shape `api/post/publish` accepts. */
export type AfdianPost = ReturnType<typeof buildNightlyPost>;

/** Why a publish failed: the login cookie expired, Afdian refused the post, or the outcome can't be known. */
export type AfdianFailureReason = "session_expired" | "rejected" | "unknown_outcome";

/** A failed Afdian call with the reason the alert needs to say what to do next. */
export class AfdianPublishError extends Error {
    constructor(readonly reason: AfdianFailureReason, message: string) {
        super(message);
        this.name = "AfdianPublishError";
    }
}

/** The creator-side Afdian calls the nightly post makes. */
export type AfdianNightlyClient = {
    hasPostTitled: (title: string) => Promise<boolean>;
    publish: (post: AfdianPost) => Promise<string | null>;
};

const ORIGIN = "https://afdian.com";
// The sponsor plan whose members see nightly posts (Bot_UP posted to the same plan).
const NIGHTLY_PLAN_IDS = ",64ad88e67d4a11f1aa175254001e7c00";
// Afdian's "please log in again" code for a missing or expired auth_token cookie.
const LOGIN_REQUIRED = 40101;
const RECENT_POSTS = 10;
const MAXIMUM_RESPONSE_BYTES = 65_536;
const REQUEST_TIMEOUT_MS = 15_000;
const BEIJING_OFFSET_MS = 8 * 60 * 60_000;

/** Builds the bilingual sponsor post: title by release date, then client and server links and their expiry. */
export function buildNightlyPost(release: NightlyRelease) {
    const releaseDate = new Date(`${release.releaseDate}T00:00:00.000Z`);
    const content = [
        "每日构建现已发布。", "",
        link("客户端下载", release.clientUrl),
        link("Windows 专用服务器下载", release.serverUrl), "",
        `下载链接将于 ${chineseDateTime(new Date(release.expiresAt.valueOf() + BEIJING_OFFSET_MS))}（北京时间）失效。`, "",
        "Nightly build is now available.", "",
        link("Client download", release.clientUrl),
        link("Windows dedicated server download", release.serverUrl), "",
        `These download links expire on ${englishDateTime(release.expiresAt)} UTC.`,
    ].join("\n");
    return {
        post_id: "", vote_id: "", cate: "normal", title: `每日构建 - ${chineseDate(releaseDate)} / Nightly Build - ${englishDate(releaseDate)}`,
        content, pics: "", album_ids: "", attachment: [], audio: "", audio_thumb: "", cover: "", group_id: "",
        is_feed: 0, is_public: 0, min_price: 0, optype: "publish", plan_ids: NIGHTLY_PLAN_IDS, preview_text: "",
        timing: "", type: 0, video: "", video_thumb: "",
    } as const;
}

/** Talks to Afdian as the creator: lists recent posts publicly, publishes with the `auth_token` login cookie. */
export function createAfdianNightlyClient(fetcher: typeof fetch, creatorUserId: string, authToken: string): AfdianNightlyClient {
    return {
        async hasPostTitled(title) {
            const query = new URLSearchParams({ user_id: creatorUserId, type: "old", per_page: String(RECENT_POSTS), all: "1" });
            const response = await fetcher(`${ORIGIN}/api/post/get-list?${query}`, { redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
            if (!response.ok) throw new Error(`Afdian post list returned HTTP ${response.status}`);
            const body = await boundedJson(response, MAXIMUM_RESPONSE_BYTES);
            if (!isRecord(body) || body.ec !== 200 || !isRecord(body.data) || !Array.isArray(body.data.list)) throw new Error("Afdian post list is invalid");
            return body.data.list.some((post) => isRecord(post) && post.title === title);
        },
        async publish(post) {
            const response = await fetcher(`${ORIGIN}/api/post/publish`, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), body: JSON.stringify(post),
                headers: { accept: "application/json", "content-type": "application/json", cookie: `auth_token=${authToken}` },
            }).catch(() => { throw new AfdianPublishError("unknown_outcome", "Afdian did not answer the publish request"); });
            return publishedPostId(response.status, await boundedJson(response, MAXIMUM_RESPONSE_BYTES).catch(() => null));
        },
    };
}

// Turns Afdian's reply into the new post's id, or the failure reason; only `ec: 200` proves the post exists.
function publishedPostId(status: number, body: unknown): string | null {
    const ec = isRecord(body) ? body.ec : undefined;
    if (ec === LOGIN_REQUIRED || status === 401 || status === 403) throw new AfdianPublishError("session_expired", "Afdian asked to log in again (ec 40101)");
    if (typeof ec === "number" && ec !== 200) throw new AfdianPublishError("rejected", `Afdian rejected the post (ec ${ec})`);
    if (ec !== 200 || !isRecord(body)) throw new AfdianPublishError("unknown_outcome", `Afdian returned HTTP ${status} without a result`);
    const data = isRecord(body.data) ? body.data : {};
    const id = data.post_id ?? data.id;
    return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(id) ? id : null;
}

// Wraps a download in a link; the signed URL's `&` must be escaped inside the attribute.
function link(label: string, url: string): string {
    return `<a href="${url.replaceAll("&", "&amp;").replaceAll("\"", "&quot;")}">${label}</a>`;
}

// Writes a UTC date the way the Chinese title does, such as 2026年12月5日.
function chineseDate(date: Date): string {
    return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

// Writes a date and hh:mm, such as 2026年12月8日 06:24, from a date already shifted to the wanted time zone.
function chineseDateTime(date: Date): string {
    return `${chineseDate(date)} ${date.toISOString().slice(11, 16)}`;
}

// Writes a UTC date the way the English title does, such as December 5, 2026.
function englishDate(date: Date): string {
    return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(date);
}

// Writes a UTC date and time, such as December 7, 2026 at 22:24.
function englishDateTime(date: Date): string {
    return `${englishDate(date)} at ${date.toISOString().slice(11, 16)}`;
}
