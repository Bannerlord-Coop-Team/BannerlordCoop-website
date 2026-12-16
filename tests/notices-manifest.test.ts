// Keep shared fields and limits in sync with MainMenuNoticeManifestParser (BannerlordCoop PR #5022).
// CI also enforces website authoring rules for link hosts and artwork.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IHDR_TYPE_OFFSET = 12;
const IHDR_WIDTH_OFFSET = 16;
const IHDR_HEIGHT_OFFSET = 20;
const IHDR_BIT_DEPTH_OFFSET = 24;
const IHDR_COLOR_TYPE_OFFSET = 25;
const PNG_BIT_DEPTH = 8;
const PNG_COLOR_RGB = 2;
const PNG_COLOR_RGBA = 6;
const MAX_NOTICES = 10;
const MAX_CAPTION_LENGTH = 80;
const MAX_LINK_LENGTH = 2048;
const MIN_INT32 = -(2 ** 31);
const MAX_INT32 = 2 ** 31 - 1;
const MAX_IMAGE_BYTES = 1024 * 1024;
const IMAGE_WIDTH = 960;
const IMAGE_HEIGHT = 540;
const ID_PATTERN = /^[a-z0-9-]{1,64}$/u;
const IMAGE_URL_PATTERN = /^\/notices\/[a-z0-9-]+\.png$/u;
const ALLOWED_LINK_HOSTS = new Set([
    "bannerlordcoop.com",
    "www.bannerlordcoop.com",
    "moddb.com",
    "www.moddb.com",
    "competition.taleworlds.com",
]);

/** Identifies parsed JSON objects so the test can read their fields. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the signed 32-bit range used for notice order in the mod parser. */
function isInt32(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= MIN_INT32 && value <= MAX_INT32;
}

/** Applies the website's rule for HTTPS links on allowed hosts without credentials. */
function isAllowedLink(value: string): boolean {
    if (!URL.canParse(value)) return false;

    const { protocol, hostname, username, password } = new URL(value);
    return protocol === "https:" && ALLOWED_LINK_HOSTS.has(hostname) && username === "" && password === "";
}

/** Checks the PNG header and file size against the website's artwork rules. */
function assertNoticeImage(image: string, bytes: Buffer): void {
    assert.ok(bytes.length <= MAX_IMAGE_BYTES, `${image} exceeds the ${MAX_IMAGE_BYTES}-byte limit`);
    assert.deepEqual(bytes.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE, `${image} has an invalid PNG signature`);
    assert.ok(bytes.length > IHDR_COLOR_TYPE_OFFSET, `${image} has a truncated PNG header`);
    assert.equal(bytes.toString("latin1", IHDR_TYPE_OFFSET, IHDR_WIDTH_OFFSET), "IHDR", `${image} must start with an IHDR chunk`);
    assert.equal(bytes.readUInt32BE(IHDR_WIDTH_OFFSET), IMAGE_WIDTH, `${image} width`);
    assert.equal(bytes.readUInt32BE(IHDR_HEIGHT_OFFSET), IMAGE_HEIGHT, `${image} height`);
    assert.equal(bytes[IHDR_BIT_DEPTH_OFFSET], PNG_BIT_DEPTH, `${image} bit depth`);
    const colorType = bytes[IHDR_COLOR_TYPE_OFFSET];
    assert.ok(colorType === PNG_COLOR_RGB || colorType === PNG_COLOR_RGBA, `${image} must be truecolor RGB or RGBA`);
}

test("manifest entries meet the main menu notice requirements", () => {
    const manifest: unknown = JSON.parse(readFileSync(join(PUBLIC_DIR, "notices", "notices.json"), "utf8"));
    assert.ok(isRecord(manifest), "manifest must be an object");
    assert.equal(manifest.version, 1, "manifest version must be 1");
    assert.ok(Array.isArray(manifest.notices), "notices must be an array");
    const notices: unknown[] = manifest.notices;
    assert.ok(notices.length <= MAX_NOTICES, `manifest may contain at most ${MAX_NOTICES} notices`);

    const ids = new Set<string>();
    for (const [index, notice] of notices.entries()) {
        assert.ok(isRecord(notice), `notices[${index}] must be an object`);
        const { id, order, caption, linkUrl, imageUrl } = notice;
        assert.ok(typeof id === "string", `notices[${index}].id must be a string`);
        assert.match(id, ID_PATTERN, `invalid notice id: ${JSON.stringify(id)}`);
        assert.ok(!ids.has(id), `duplicate notice id: ${id}`);
        ids.add(id);
        assert.ok(isInt32(order), `${id} order must be a 32-bit integer`);

        assert.ok(typeof caption === "string", `${id} caption must be a string`);
        const trimmedCaption = caption.trim();
        assert.ok(
            trimmedCaption.length >= 1 && trimmedCaption.length <= MAX_CAPTION_LENGTH,
            `${id} caption must be 1 to ${MAX_CAPTION_LENGTH} characters after trimming`,
        );
        assert.doesNotMatch(trimmedCaption, /[\r\n]/u, `${id} caption must be a single line`);

        assert.ok(typeof linkUrl === "string", `${id} linkUrl must be a string`);
        assert.ok(linkUrl.length <= MAX_LINK_LENGTH, `${id} linkUrl exceeds ${MAX_LINK_LENGTH} characters`);
        assert.ok(isAllowedLink(linkUrl), `${id} linkUrl must use HTTPS and an allowed host without credentials: ${linkUrl}`);

        assert.ok(typeof imageUrl === "string", `${id} imageUrl must be a string`);
        assert.match(imageUrl, IMAGE_URL_PATTERN, `${id} imageUrl must point to a PNG under /notices/`);
        assertNoticeImage(`${id} image (${imageUrl})`, readFileSync(join(PUBLIC_DIR, imageUrl)));
    }
});

test("the link guard requires HTTPS, an allowed host, and no credentials", () => {
    const allowed = [
        "https://bannerlordcoop.com/hosting",
        "https://www.bannerlordcoop.com/",
        "https://moddb.com/news",
        "https://www.moddb.com/mods/bannerlord-coop",
        "https://competition.taleworlds.com/events/current?view=entries",
    ];
    const blocked = [
        "not a URL",
        "http://bannerlordcoop.com/hosting",
        "https://bannerlordcoop.com.example.com/",
        "https://example.com/bannerlordcoop.com",
        "https://www.moddb.com.example.com/",
        "https://taleworlds.com/",
        "https://user@bannerlordcoop.com/",
        "https://:password@competition.taleworlds.com/",
    ];

    for (const url of allowed) assert.ok(isAllowedLink(url), `expected to allow ${url}`);
    for (const url of blocked) assert.ok(!isAllowedLink(url), `expected to block ${url}`);
});
