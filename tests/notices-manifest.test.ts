// Checks public/notices/notices.json against the rules the mod's main menu applies, so an edit the game would drop fails CI.
// Links are the exception: the mod opens any https link, and the curated list below is this site's own typo guard.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const PUBLIC_DIR = join(process.cwd(), "public");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_NOTICES = 10;
const MAX_CAPTION_LENGTH = 80;
const MAX_IMAGE_BYTES = 1024 * 1024;
const IMAGE_WIDTH = 960;
const IMAGE_HEIGHT = 540;
const ID_PATTERN = /^[a-z0-9-]{1,64}$/u;
const SITE_HOSTS = new Set(["bannerlordcoop.com", "www.bannerlordcoop.com"]);
const MODDB_HOSTS = new Set(["moddb.com", "www.moddb.com"]);
const MODDB_MOD_PATH = "/mods/bannerlord-coop";
// TaleWorlds' War Sails Modding Competition: the vote page with no query, or the Steam login whose only query is `?vote=<entry>`.
const COMPETITION_HOST = "competition.taleworlds.com";
const COMPETITION_VOTE_PATH = "/vote";
const COMPETITION_STEAM_LOGIN_PATH = "/auth/steam";
const COMPETITION_VOTE_QUERY = /^\?vote=[0-9]{1,9}$/u;

type Notice = { id: unknown; order: unknown; imageUrl: unknown; caption: unknown; linkUrl: unknown };

const manifest = JSON.parse(readFileSync(join(PUBLIC_DIR, "notices", "notices.json"), "utf8")) as { version: unknown; notices: Notice[] };

/** Curated links: https on our site, the ModDB mod page, or the War Sails competition vote links. Extend it with the content that needs it. */
function isAllowedLink(value: string): boolean {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return false;
    if (SITE_HOSTS.has(url.hostname)) return true;
    if (url.hostname === COMPETITION_HOST) {
        if (url.pathname === COMPETITION_VOTE_PATH) return url.search === "";
        return url.pathname === COMPETITION_STEAM_LOGIN_PATH && COMPETITION_VOTE_QUERY.test(url.search);
    }
    return MODDB_HOSTS.has(url.hostname) && (url.pathname === MODDB_MOD_PATH || url.pathname.startsWith(`${MODDB_MOD_PATH}/`));
}

test("manifest has a supported version and a bounded notice list", () => {
    assert.equal(manifest.version, 1);
    assert.ok(Array.isArray(manifest.notices));
    assert.ok(manifest.notices.length >= 1 && manifest.notices.length <= MAX_NOTICES);
});

test("notice ids are unique slugs and orders are integers", () => {
    const ids = manifest.notices.map((notice) => notice.id);
    for (const notice of manifest.notices) {
        assert.equal(typeof notice.id, "string");
        assert.match(notice.id as string, ID_PATTERN);
        assert.ok(Number.isInteger(notice.order), `${notice.id} order must be an integer`);
    }
    assert.equal(new Set(ids).size, ids.length);
});

test("captions are short single lines", () => {
    for (const notice of manifest.notices) {
        assert.equal(typeof notice.caption, "string");
        const caption = (notice.caption as string).trim();
        assert.ok(caption.length >= 1 && caption.length <= MAX_CAPTION_LENGTH, `${notice.id} caption length`);
        assert.doesNotMatch(caption, /[\r\n]/u);
    }
});

test("links only go to our site, the ModDB mod page or the competition vote links", () => {
    for (const notice of manifest.notices) {
        assert.equal(typeof notice.linkUrl, "string");
        assert.ok(isAllowedLink(notice.linkUrl as string), `${notice.id} link ${String(notice.linkUrl)}`);
    }
    assert.equal(isAllowedLink("http://bannerlordcoop.com/hosting"), false);
    assert.equal(isAllowedLink("https://bannerlordcoop.com.example.com/"), false);
    assert.equal(isAllowedLink("https://www.moddb.com/mods/other-mod"), false);
    assert.equal(isAllowedLink("https://user@bannerlordcoop.com/"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/vote"), true);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/vote?vote=28"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/auth/steam?vote=28"), true);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/auth/steam"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/auth/steam?vote=abc"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/auth/steam?vote=28&redirect=https://example.com"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/auth/steam/callback?vote=28"), false);
    assert.equal(isAllowedLink("https://competition.taleworlds.com/"), false);
    assert.equal(isAllowedLink("https://taleworlds.com/vote"), false);
});

test("images are same-site 960x540 truecolor PNGs under 1 MiB", () => {
    for (const notice of manifest.notices) {
        assert.equal(typeof notice.imageUrl, "string");
        const imageUrl = notice.imageUrl as string;
        assert.match(imageUrl, /^\/notices\/[a-z0-9-]+\.png$/u, `${notice.id} image path`);
        const path = join(PUBLIC_DIR, ...imageUrl.split("/").filter(Boolean));
        assert.ok(statSync(path).size <= MAX_IMAGE_BYTES, `${imageUrl} is over 1 MiB`);
        const bytes = readFileSync(path);
        assert.deepEqual(bytes.subarray(0, 8), PNG_SIGNATURE, `${imageUrl} is not a PNG`);
        assert.equal(bytes.readUInt32BE(16), IMAGE_WIDTH, `${imageUrl} width`);
        assert.equal(bytes.readUInt32BE(20), IMAGE_HEIGHT, `${imageUrl} height`);
        // 8-bit RGB or RGBA keeps the file on the plain truecolor path the game's texture loader reads.
        assert.equal(bytes[24], 8, `${imageUrl} bit depth`);
        assert.ok(bytes[25] === 2 || bytes[25] === 6, `${imageUrl} must be truecolor RGB or RGBA`);
    }
});
