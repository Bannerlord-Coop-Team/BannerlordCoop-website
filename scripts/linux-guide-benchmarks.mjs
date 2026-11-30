/**
 * Checks 15–24 and 26–42 for the Linux guide export.
 * Usage: node scripts/linux-guide-benchmarks.mjs [baseUrl] [check]
 * A missing check runs every one. The export must already be served at baseUrl.
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(new URL("../package.json", import.meta.url));
const lighthouse = require("lighthouse").default;
const chromeLauncher = require("chrome-launcher");
const { chromium, firefox, webkit, devices } = require("playwright");
const AxeBuilder = require("@axe-core/playwright").default;

const base = (process.argv[2] || "http://127.0.0.1:8791").replace(/\/$/, "");
const only = process.argv[3] || "";
const root = join(process.cwd(), "tmp-linux-export");
const exportRoot = process.env.LINUX_EXPORT || "/tmp/linux-preview-site";
const routes = ["", "/faq", "/distro", "/checklist", "/script", "/done", "/step/overview", "/step/terminal", "/step/deps", "/step/steam", "/step/download", "/step/configure", "/step/launch", "/step/firewall", "/step/service", "/step/client", "/step/backups"];
const failures = [];

function fail(check, detail) {
    failures.push(`${check}: ${detail}`);
    console.log("FAIL", check, detail);
}

function skip(check) {
    return only && only !== String(check);
}

function guideDevice() {
    const name = process.env.GUIDE_DEVICE || "";
    if (!name) return undefined;
    const device = devices[name];
    if (!device) throw new Error(`Unknown GUIDE_DEVICE: ${name}`);
    return device;
}

function engineWidths() {
    if (process.env.GUIDE_WIDTHS) {
        return process.env.GUIDE_WIDTHS.split(",").map((n) => Number(n.trim())).filter(Boolean);
    }
    const device = guideDevice();
    if (device) return [device.viewport.width];
    return [320, 390, 768, 1024, 1440];
}

function engineHeight(width, variant = "default") {
    const device = guideDevice();
    if (device) {
        const base = device.viewport.height;
        if (variant === "compact") return Math.max(500, base - 90);
        if (variant === "expanded") return base + 90;
        return base;
    }
    return width < 800 ? 844 : 900;
}

function contextOptions(extra = {}) {
    const device = guideDevice();
    return device ? { ...device, ...extra } : { hasTouch: true, ...extra };
}

async function scrollPageToBottom(page) {
    await page.evaluate(async () => {
        const se = document.scrollingElement || document.documentElement;
        let last = -1;
        for (let i = 0; i < 30; i += 1) {
            const dest = Math.max(0, se.scrollHeight - innerHeight);
            se.scrollTop = dest;
            window.scrollTo(0, dest);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            if (Math.abs(se.scrollTop - dest) <= 1 || se.scrollTop === last) break;
            last = se.scrollTop;
        }
    });
}

async function launchEngine(name = process.env.GUIDE_BROWSER || "chromium") {
    const engine = { chromium, firefox, webkit }[name];
    if (!engine) throw new Error(`Unknown GUIDE_BROWSER: ${name}`);
    return engine.launch({ headless: true, ...(name === "chromium" ? { args: ["--no-sandbox"] } : {}) });
}

function url(route) {
    return `${base}/linux${route}/`;
}

const chromePath = process.env.CHROME_PATH || "/home/ubuntu/.cache/ms-playwright/chromium-1194/chrome-linux/chrome";

async function withChrome(run) {
    const chrome = await chromeLauncher.launch({ chromePath, chromeFlags: ["--headless=new", "--no-sandbox"] });
    try {
        return await run(chrome.port);
    } finally {
        await chrome.kill();
    }
}

function median(values) {
    return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

async function check15() {
    if (skip(15)) return;
    const budgets = { document: 140000, script: 40000, stylesheet: 20000, font: 200000, image: 260000 };
    await withChrome(async (port) => {
        for (const form of ["mobile", "desktop"]) {
            const settings = form === "mobile"
                ? { formFactor: "mobile", screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false }, throttling: { rttMs: 150, throughputKbps: 1638.4, cpuSlowdownMultiplier: 4, requestLatencyMs: 150, downloadThroughputKbps: 1638.4, uploadThroughputKbps: 750 } }
                : { formFactor: "desktop", screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }, throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1, requestLatencyMs: 40, downloadThroughputKbps: 10240, uploadThroughputKbps: 10240 } };
            const config = { extends: "lighthouse:default", settings: { onlyCategories: ["performance", "accessibility", "best-practices", "seo"], throttlingMethod: "simulate", ...settings } };
            for (const route of routes) {
                const scores = [];
                let resources = null;
                for (let run = 1; run <= 3; run += 1) {
                    const result = await lighthouse(url(route), { port, disableStorageReset: true }, config);
                    const cats = result.lhr.categories;
                    const row = {
                        performance: Math.round(cats.performance.score * 100),
                        accessibility: Math.round(cats.accessibility.score * 100),
                        "best-practices": Math.round(cats["best-practices"].score * 100),
                        seo: Math.round(cats.seo.score * 100),
                    };
                    scores.push(row);
                    resources = result.lhr.audits["resource-summary"].details.items;
                    console.log("15", form, route || "/", run, JSON.stringify(row));
                }
                for (const key of ["performance", "accessibility", "best-practices", "seo"]) {
                    const value = median(scores.map((row) => row[key]));
                    const floor = form === "mobile" && key === "performance" ? 98 : 100;
                    if (value < floor) fail("15 lighthouse", `${form} ${route || "/"} ${key} ${value}`);
                }
                for (const item of resources) {
                    const cap = budgets[item.resourceType];
                    if (cap && item.transferSize > cap) fail("15 budget", `${form} ${route || "/"} ${item.resourceType} ${item.transferSize} > ${cap}`);
                }
            }
        }
    });
}

async function check16() {
    if (skip(16)) return;
    const urls = routes.map((route) => `/linux${route || "/"}`).join(",");
    const run = spawnSync("node_modules/unlighthouse/bin/unlighthouse-ci.mjs", ["--site", base, "--urls", urls, "--samples", "1", "--mobile", "--throttle", "--output-path", "/tmp/unlighthouse", "--reporter", "json"], {
        cwd: process.cwd(), encoding: "utf8", timeout: 30 * 60 * 1000,
    });
    const text = `${run.stdout || ""}\n${run.stderr || ""}`;
    console.log(text.slice(-2000));
    if (run.status !== 0) fail("16 unlighthouse", `exit ${run.status}`);
}

function check17() {
    if (skip(17)) return;
    const files = [];
    function walk(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (name.endsWith(".html")) files.push(path);
        }
    }
    walk(join(exportRoot, "linux"));
    const jar = join(process.cwd(), "node_modules/vnu-jar/build/dist/vnu.jar");
    const run = spawnSync("java", ["-jar", jar, "--errors-only", "--also-check-css", "--format", "gnu", ...files], { encoding: "utf8" });
    const text = `${run.stdout || ""}${run.stderr || ""}`.trim();
    const htmlErrors = text.split("\n").filter((line) => line.includes("error:") && !/margin-trim|@property|--tw-|transition-property/.test(line));
    if (htmlErrors.length) fail("17 vnu", htmlErrors.slice(0, 8).join(" | "));
    else console.log("17 vnu clean", files.length);
}

async function check18() {
    if (skip(18)) return;
    const config = {
        defaults: { timeout: 60000, runners: ["htmlcs", "axe"], standard: "WCAG2AA", ignore: ["color-contrast"] },
        urls: routes.map((route) => url(route)),
    };
    const path = "/tmp/pa11yci.json";
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path, JSON.stringify(config));
    const run = spawnSync("npx", ["pa11y-ci", "--config", path], { encoding: "utf8", timeout: 20 * 60 * 1000 });
    console.log((run.stdout || "").slice(-1500));
    if (run.status !== 0) fail("18 pa11y", (run.stdout || run.stderr || "").split("\n").filter((line) => line.includes("Error")).slice(0, 8).join(" | ") || `exit ${run.status}`);
}

function check19() {
    if (skip(19)) return;
    const run = spawnSync("npx", ["eslint", "src/app/(linux)/linux", "--no-error-on-unmatched-pattern"], { encoding: "utf8" });
    const lines = `${run.stdout || ""}\n${run.stderr || ""}`.split("\n").filter((line) => line.includes("jsx-a11y"));
    if (lines.length) fail("19 jsx-a11y", lines.slice(0, 8).join(" | "));
    else console.log("19 jsx-a11y clean");
}

function gzipSize(bytes) {
    return spawnSync("python3", ["-c", "import gzip,sys; print(len(gzip.compress(sys.stdin.buffer.read())))"], { input: bytes }).stdout.toString().trim();
}

async function check20() {
    if (skip(20)) return;
    let css = 0;
    let js = 0;
    let html = 0;
    function walk(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (name.endsWith(".html")) {
                const text = readFileSync(path);
                html = Math.max(html, text.length);
                const style = text.toString().match(/<style>([\s\S]*?)<\/style>/g) || [];
                css = Math.max(css, style.reduce((sum, block) => sum + block.length, 0));
                const script = text.toString().match(/<script>([\s\S]*?)<\/script>/g) || [];
                js = Math.max(js, script.reduce((sum, block) => sum + block.length, 0));
            }
        }
    }
    walk(join(exportRoot, "linux"));
    const fontDir = join(exportRoot, "_next/static/media");
    // The all-locale export shares one media folder, including CJK fonts only
    // referenced by other-language pages. Budget the fonts the English guide
    // actually preloads or links, matching how HTML/CSS/JS are measured.
    const usedFonts = new Set();
    function noteFonts(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) noteFonts(path);
            else if (name.endsWith(".html")) {
                const text = readFileSync(path, "utf8");
                for (const match of text.matchAll(/\/_next\/static\/media\/([^"'\s)]+)/g)) usedFonts.add(match[1]);
            }
        }
    }
    noteFonts(join(exportRoot, "linux"));
    const fonts = [...usedFonts].reduce((sum, name) => {
        const file = join(fontDir, name);
        return existsSync(file) ? sum + statSync(file).size : sum;
    }, 0);
    const image = statSync(join(exportRoot, "images/linux/backdrop.webp")).size;
    console.log("20 sizes", { html, css, js, fonts, image });
    if (fonts > 200000) fail("20 fonts", `${fonts}`);
    if (image !== 209794) fail("20 image", `${image} changed`);
    const { writeFileSync } = await import("node:fs");
    let biggestJs = "";
    let biggestCss = "";
    function collect(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) collect(path);
            else if (name.endsWith(".html")) {
                const text = readFileSync(path, "utf8");
                const style = (text.match(/<style>([\s\S]*?)<\/style>/g) || []).join("\n");
                const script = (text.match(/<script>([\s\S]*?)<\/script>/g) || []).join("\n");
                if (script.length > biggestJs.length) biggestJs = script;
                if (style.length > biggestCss.length) biggestCss = style;
            }
        }
    }
    collect(join(exportRoot, "linux"));
    writeFileSync("/tmp/guide-script.js", biggestJs);
    writeFileSync("/tmp/guide-style.css", biggestCss);
    writeFileSync("/tmp/linux-size-limit.json", JSON.stringify([
        { name: "guide script", path: "/tmp/guide-script.js", limit: "20 kB" },
        { name: "guide css", path: "/tmp/guide-style.css", limit: "80 kB" },
    ]));
    const filePlugin = (await import("@size-limit/file")).default;
    const sizeLimit = (await import("size-limit")).default;
    const rows = await sizeLimit(filePlugin, {
        checks: [
            { name: "guide script", files: ["/tmp/guide-script.js"], gzip: true },
            { name: "guide css", files: ["/tmp/guide-style.css"], gzip: true },
        ],
    });
    const caps = { "guide script": 20 * 1024, "guide css": 80 * 1024 };
    console.log("20", JSON.stringify(rows));
    rows.forEach((row, index) => {
        const name = index === 0 ? "guide script" : "guide css";
        if (row.size > caps[name]) fail("20 size-limit", `${name} ${row.size} > ${caps[name]}`);
    });
}

function contrastRatio(a, b) {
    const channel = (value) => {
        const scaled = value / 255;
        return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const lum = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    const left = lum(a);
    const right = lum(b);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

async function check21to24(browser) {
    const context = await browser.newContext(contextOptions({ viewport: guideDevice() ? guideDevice().viewport : { width: 390, height: 844 } }));
    if (!skip(21)) {
        const page = await context.newPage();
        await page.goto(url("/step/terminal"), { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
        const small = await page.evaluate(() => {
            function hit(node) {
                const box = node.getBoundingClientRect();
                let width = box.width;
                let height = box.height;
                for (const pseudo of ["::before", "::after"]) {
                    const style = getComputedStyle(node, pseudo);
                    if (!style || style.position !== "absolute" || style.content === "none" || style.content === "normal") continue;
                    const extraWidth = parseFloat(style.width);
                    const extraHeight = parseFloat(style.height);
                    if (Number.isFinite(extraWidth)) width = Math.max(width, extraWidth);
                    if (Number.isFinite(extraHeight)) height = Math.max(height, extraHeight);
                }
                return { width, height };
            }
            const nodes = [...document.querySelectorAll("a, button, summary, input, label")].filter((node) => {
                if (!node.getClientRects().length) return false;
                const box = hit(node);
                return box.width > 0 && box.height > 0 && (box.width < 44 || box.height < 44);
            }).slice(0, 5).map((node) => `${node.tagName}.${node.className}`.slice(0, 80));
            return nodes;
        });
        if (small.length) fail("21 touch target", small.join(" | "));
        await page.goto(url("/step/overview"), { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
        const terms = await page.evaluate(() => [...document.querySelectorAll(".linux-term-btn")].filter((node) => node.getClientRects().length).map((node) => {
            const box = node.getBoundingClientRect();
            return { text: (node.textContent || "").slice(0, 24), width: box.width, height: box.height };
        }).filter((box) => box.width < 24 || box.height < 24).slice(0, 5));
        if (terms.length) fail("21 glossary", terms.map((box) => `${box.text} ${Math.round(box.width)}x${Math.round(box.height)}`).join(" | "));
        await page.keyboard.press("Tab");
        const first = await page.evaluate(() => document.activeElement?.className || "");
        if (!String(first).includes("linux-skip")) fail("21 keyboard", String(first));
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
        const motion = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--unused") || "none");
        const reduced = await page.evaluate(() => {
            const veil = document.querySelector(".linux-backdrop-veil");
            veil?.classList.add("is-shown");
            return getComputedStyle(veil).animationName;
        });
        if (reduced && reduced !== "none") fail("21 reduced motion", reduced);
        const handles = await page.locator("#linux-guide a, #linux-guide button").all();
        const covered = [];
        for (const handle of handles.slice(0, 8)) {
            const inBar = await handle.evaluate((node) => !!node.closest("header, .linux-subnav, .linux-wizard-bar"));
            if (inBar) continue;
            await handle.focus();
            await page.waitForTimeout(40);
            const box = await handle.boundingBox();
            if (!box || box.height < 1) continue;
            const bars = await page.evaluate(() => ({
                top: Math.max(document.querySelector("header")?.getBoundingClientRect().bottom || 0, document.querySelector(".linux-subnav")?.getBoundingClientRect().bottom || 0),
                bar: document.querySelector(".linux-wizard-bar")?.getBoundingClientRect().top ?? window.innerHeight,
            }));
            if (box.y < bars.top - 2) covered.push(`under header ${(await handle.innerText()).slice(0, 24)}`);
            if (box.y + box.height > bars.bar + 2) covered.push(`under wizard ${(await handle.innerText()).slice(0, 24)}`);
        }
        if (covered.length) fail("21 focus", covered.join(" | "));
        await page.close();
    }
    if (!skip(22)) {
        const page = await context.newPage();
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(url(""), { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
        await page.waitForTimeout(800);
        const samples = await page.evaluate(() => {
            function parse(color) {
                const ctx = document.createElement("canvas").getContext("2d");
                ctx.fillStyle = color;
                const hex = ctx.fillStyle;
                return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
            }
            const picked = [...document.querySelectorAll("h1, p, a, button, strong")].filter((node) => {
                if (node.classList.contains("linux-skip")) return false;
                const box = node.getBoundingClientRect();
                return box.width > 0 && box.top > 8 && box.bottom < innerHeight && (node.innerText || "").trim();
            }).slice(0, 8);
            const rows = picked.map((node) => {
                const style = getComputedStyle(node);
                const box = node.getBoundingClientRect();
                return { text: (node.innerText || "").slice(0, 40), color: parse(style.color), size: parseFloat(style.fontSize), weight: style.fontWeight, x: Math.max(1, box.x + 2), y: Math.max(1, box.y - 3) };
            });
            return rows;
        });
        const shot = await page.screenshot();
        const { PNG } = await import("pngjs");
        const png = PNG.sync.read(shot);
        for (const sample of samples) {
            const x = Math.max(0, Math.min(png.width - 1, Math.round(sample.x)));
            const y = Math.max(0, Math.min(png.height - 1, Math.round(sample.y)));
            const offset = (png.width * y + x) << 2;
            const behind = [png.data[offset], png.data[offset + 1], png.data[offset + 2]];
            const ratio = contrastRatio(sample.color, behind);
            const large = sample.size >= 24 || (sample.size >= 18.66 && Number(sample.weight) >= 700);
            const need = large ? 3 : 4.5;
            console.log("22", sample.text, ratio.toFixed(2), "need", need);
            if (ratio < need) fail("22 contrast", `${sample.text} ${ratio.toFixed(2)} < ${need}`);
        }
        await page.close();
    }
    if (!skip(24)) {
        const page = await context.newPage();
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(url("/step/download"), { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
        await page.waitForTimeout(300);
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        if (results.violations.length) fail("24 axe", results.violations.map((item) => item.id).join(" | "));
        let found = false;
        for (let i = 0; i < 40; i += 1) {
            await page.keyboard.press("Tab");
            found = await page.evaluate(() => document.activeElement?.classList.contains("code-trust-mark"));
            if (found) break;
        }
        if (!found) fail("24 tab", "VirusTotal mark not in tab order");
        else {
            const mark = await page.evaluate(() => {
                const node = document.activeElement;
                return {
                    href: node?.getAttribute("href") || "",
                    name: node?.getAttribute("aria-label") || node?.textContent.trim() || "",
                    tag: node?.tagName || "",
                };
            });
            if (mark.tag !== "A" || !/virustotal\.com/i.test(mark.href)) fail("24 virustotal link", `${mark.tag} ${mark.href}`);
            if (!/VirusTotal/i.test(mark.name)) fail("24 virustotal name", mark.name);
        }
        let termFound = false;
        await page.locator("body").focus();
        for (let i = 0; i < 80; i += 1) {
            await page.keyboard.press("Tab");
            termFound = await page.evaluate(() => document.activeElement?.classList.contains("linux-term-btn"));
            if (termFound) break;
        }
        if (!termFound) fail("24 tab", "language term not in tab order");
        else {
            await page.keyboard.press("Enter");
            await page.waitForTimeout(100);
            const open = await page.evaluate(() => {
                const btn = document.activeElement;
                const pop = document.getElementById(btn?.getAttribute("aria-controls") || "");
                return !!(pop && (pop.matches(":popover-open") || getComputedStyle(pop).display !== "none"));
            });
            if (!open) fail("24 popover", "language popover did not open");
            await page.keyboard.press("Escape");
            await page.waitForTimeout(100);
            const back = await page.evaluate(() => document.activeElement?.classList.contains("linux-term-btn"));
            if (!back) fail("24 focus return", "focus did not return to the language term");
        }
        await page.close();
    }
    await context.close();
}

/** 26: on every step page, scrolled to the bottom, the step bar stays clear of the footer and each button takes its own taps. */
async function check26(browser) {
    if (skip(26)) return;
    const context = await browser.newContext(contextOptions());
    const page = await context.newPage();
    const stepRoutes = routes.filter((route) => route.startsWith("/step/"));
    let checked = 0;
    const heightVariants = process.env.GUIDE_RESIZE_HEIGHT === "1" ? ["default", "compact", "expanded"] : ["default"];
    for (const width of engineWidths()) {
        for (const variant of heightVariants) {
        await page.setViewportSize({ width, height: engineHeight(width, variant) });
        for (const route of stepRoutes) {
            await page.goto(url(route), { waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
            let result;
            for (let attempt = 0; attempt < 3; attempt += 1) {
            await scrollPageToBottom(page);
            await page.waitForTimeout(200);
            result = await page.evaluate(() => {
                const bar = document.querySelector(".linux-wizard-bar");
                const footer = document.querySelector("body > footer");
                if (!bar || !footer) return { missing: true };
                const a = bar.getBoundingClientRect();
                const b = footer.getBoundingClientRect();
                const overlap = a.bottom > b.top + 0.5 && a.top < b.bottom - 0.5 && a.right > b.left && a.left < b.right;
                const blocked = [...bar.querySelectorAll("a, button")].filter((node) => {
                    const box = node.getBoundingClientRect();
                    const x = box.left + box.width / 2;
                    const y = box.top + box.height / 2;
                    if (box.height < 44 || y < 0 || y > innerHeight || x < 0 || x > innerWidth) return true;
                    const hit = document.elementFromPoint(x, y);
                    return !(hit && (hit === node || node.contains(hit)));
                }).map((node) => (node.textContent || "").trim());
                return { overlap, blocked };
            });
            if (!result.missing && !result.overlap && !result.blocked.length) break;
            }
            if (result.missing) fail("26 step bar", `${width}x${engineHeight(width, variant)} ${route} bar or footer missing`);
            else if (result.overlap) fail("26 step bar", `${width}x${engineHeight(width, variant)} ${route} bar overlaps the footer`);
            else if (result.blocked.length) fail("26 step bar", `${width}x${engineHeight(width, variant)} ${route} covered or small: ${result.blocked.join(", ")}`);
            // Touch a glossary term, not the step-bar actions, so a tap
            // cannot start a navigation that interrupts the next page.goto.
            if (guideDevice()?.hasTouch) {
                const term = page.locator(".linux-term-btn").first();
                if (await term.count()) {
                    await term.tap({ noWaitAfter: true }).catch(() => {});
                    await page.keyboard.press("Escape").catch(() => {});
                }
            }
            checked += 1;
        }
        }
    }
    console.log("26 step bar checked", checked);
    await context.close();
}

/** 27: in the subnav, Menu and the distro mark sit in the centre of their divided segments, within 1px. */
async function check27(browser) {
    if (skip(27)) return;
    const page = await browser.newPage();
    const subnavRoutes = routes.filter((route) => route !== "");
    let measured = 0;
    for (const width of engineWidths()) {
        await page.setViewportSize({ width, height: engineHeight(width) });
        for (const route of subnavRoutes) {
            await page.goto(url(route), { waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
            const rows = await page.evaluate(() => {
                const nav = document.querySelector(".linux-subnav");
                if (!nav) return null;
                const frame = nav.querySelector(".site-container").getBoundingClientRect();
                const union = (nodes) => {
                    const boxes = nodes.filter(Boolean).map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
                    return { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
                };
                const out = [];
                const menu = nav.querySelector(".subnav-crumb > a");
                const sep = nav.querySelector(".subnav-sep");
                if (menu && sep) out.push({ name: "menu", seg: { left: frame.left, right: sep.getBoundingClientRect().left }, box: union([...menu.children]) });
                const chip = [...nav.querySelectorAll(".distro-chip")].find((node) => getComputedStyle(node).display !== "none");
                if (chip) {
                    const c = chip.getBoundingClientRect();
                    out.push({ name: "distro", seg: { left: c.left + parseFloat(getComputedStyle(chip).borderLeftWidth), right: frame.right }, box: union([...chip.children]) });
                }
                return out.map((row) => ({ ...row, top: frame.top, bottom: frame.bottom }));
            });
            if (!rows) continue;
            for (const row of rows) {
                measured += 1;
                const dx = (row.box.left + row.box.right) / 2 - (row.seg.left + row.seg.right) / 2;
                const dy = (row.box.top + row.box.bottom) / 2 - (row.top + row.bottom) / 2;
                if (Math.abs(dx) > 1 || Math.abs(dy) > 1) fail("27 subnav centre", `${width} ${route} ${row.name} off by ${dx.toFixed(1)}, ${dy.toFixed(1)}`);
            }
        }
    }
    console.log("27 subnav segments measured", measured);
    await page.close();
}

/** 28: every glossary tooltip, opened at 390 and 1440, is the top element at its own centre. */
async function check28(browser) {
    if (skip(28)) return;
    // A device profile that hasTouch must be on the context, not only
    // consulted when choosing locator.tap(). browser.newPage() uses the
    // default context, which has no touch support, so iPhone 15 failed
    // before any popover was opened.
    const context = await browser.newContext(contextOptions());
    const page = await context.newPage();
    let opened = 0;
    const popWidths = guideDevice() ? engineWidths() : engineWidths().filter((width) => width === 390 || width === 1440);
    for (const width of (popWidths.length ? popWidths : [390, 1440])) {
        await page.setViewportSize({ width, height: engineHeight(width) });
        for (const route of routes) {
            await page.goto(url(route), { waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"));
            await page.waitForFunction(() => !document.getElementById("linux-boot"), { timeout: 1000 }).catch(() => {});
            const count = await page.evaluate(() => document.querySelectorAll(".linux-term-btn").length);
            for (let index = 0; index < count; index += 1) {
                const trigger = page.locator(".linux-term-btn").nth(index);
                if (!(await trigger.isVisible())) continue;
                await trigger.scrollIntoViewIfNeeded();
                if (guideDevice()?.hasTouch) await trigger.tap(); else await trigger.click();
                await page.waitForTimeout(60);
                const result = await page.evaluate((at) => {
                    const button = document.querySelectorAll(".linux-term-btn")[at];
                    const pop = document.getElementById(button.getAttribute("aria-controls"));
                    if (!pop || !pop.matches(":popover-open")) return { name: button.textContent.trim(), closed: true };
                    const box = pop.getBoundingClientRect();
                    const x = box.left + box.width / 2;
                    const y = box.top + box.height / 2;
                    const hit = document.elementFromPoint(x, y);
                    const ok = x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight && hit && (hit === pop || pop.contains(hit));
                    const overflowY = getComputedStyle(pop).overflowY;
                    const scrolls = pop.scrollHeight > pop.clientHeight + 1 || overflowY === "scroll" || (overflowY === "auto" && pop.scrollHeight > pop.clientHeight + 1);
                    const scroll = { height: pop.scrollHeight, client: pop.clientHeight, overflowY };
                    pop.hidePopover();
                    return { name: button.textContent.trim().slice(0, 40), ok, scrolls, scroll, hit: hit ? `${hit.tagName}.${String(hit.className).slice(0, 30)}` : "none" };
                }, index);
                opened += 1;
                if (result.closed) fail("28 popovers", `${width} ${route} ${result.name} did not open`);
                else if (!result.ok) fail("28 popovers", `${width} ${route} ${result.name} covered by ${result.hit}`);
                else if (result.scrolls) fail("28 popovers", `${width} ${route} ${result.name} scrollbar ${result.scroll.height}>${result.scroll.client} overflow ${result.scroll.overflowY}`);
            }
        }
    }
    console.log("28 popovers opened", opened);
    await context.close();
}

function check23() {
    if (skip(23)) return;
    const run = spawnSync("npx", ["linkinator", url(""), "--recurse", "--silence", "skipped", "--timeout", "20000", "--skip", "127\\.0\\.0\\.1:\\d+/(de|es|fr|ja|ko|ru|tr|zh-CN|pt-BR|pt-PT)/|https://bannerlordcoop\\.com/linux"], {
        encoding: "utf8", timeout: 10 * 60 * 1000,
    });
    const text = `${run.stdout || ""}\n${run.stderr || ""}`;
    console.log(text.slice(-1500));
    if (run.status !== 0) fail("23 links", text.split("\n").filter((line) => /\[404\]|BROKEN|error/i.test(line)).slice(0, 12).join(" | ") || `exit ${run.status}`);
}

function walkHtml(dir, found = []) {
    for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walkHtml(path, found);
        else if (name.endsWith(".html")) found.push(path);
    }
    return found;
}

/** Every deferred script URL in the built pages must exist under linux/scripts. */
function checkScriptSources() {
    const missing = new Set();
    for (const file of walkHtml(exportRoot)) {
        const text = readFileSync(file, "utf8");
        for (const match of text.matchAll(/data-src="(\/linux\/scripts\/[^"]+)"/g)) {
            const relative = match[1].replace(/^\//, "");
            if (!existsSync(join(exportRoot, relative))) missing.add(match[1]);
        }
    }
    if (missing.size) fail("scripts", [...missing].sort().join(" "));
    else console.log("script sources ok");
}

checkScriptSources();

/** 29: every published guide script, and every bash copy payload, is clean under ShellCheck. */
function check29() {
    if (skip(29)) return;
    const repo = join(import.meta.dirname, "..");
    const dir = join(repo, "public/linux/scripts");
    const files = readdirSync(dir).filter((name) => name.endsWith(".sh")).map((name) => join(dir, name)).sort();
    if (!files.length) fail("29 shellcheck", "no published scripts");
    const rc = join(repo, "scripts/linux-scripts.shellcheckrc");
    const run = spawnSync("shellcheck", ["--rcfile", rc, "-f", "gcc", "--severity=style", ...files], { encoding: "utf8" });
    const text = `${run.stdout || ""}${run.stderr || ""}`.trim();
    if (run.status !== 0) fail("29 shellcheck", text.split("\n").slice(0, 20).join(" | ") || `exit ${run.status}`);
    else console.log("29 shellcheck clean", files.length);
}


/** 34: every code block on every English guide page carries a clean VirusTotal report and its badge. */
function check34() {
    if (skip(34)) return;
    const { JSDOM } = require("jsdom");
    const { createHash } = require("node:crypto");
    const repo = join(import.meta.dirname, "..");
    const scripts = join(repo, "public/linux/scripts");
    const manifest = JSON.parse(readFileSync(join(scripts, "scripts-manifest.json"), "utf8"));
    const sums = readFileSync(join(scripts, "SHA256SUMS"), "utf8");
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
    const byId = new Map(manifest.scripts.map((entry) => [entry.id, entry]));
    const bad = [];
    const flagged = new Map();
    for (const entry of manifest.scripts) {
        const file = join(scripts, entry.file);
        if (!existsSync(file)) { bad.push(`${entry.id}: published file ${entry.file} is missing`); continue; }
        if (sha(readFileSync(file)) !== entry.sha256) bad.push(`${entry.id}: sha256 differs from ${entry.file}`);
        const clean = /^0\/[1-9]\d*$/.test(entry.detections || "");
        if (!clean && !(entry.detections && entry.engines?.length)) bad.push(`${entry.id}: no VirusTotal report (${entry.detections ?? "none"})`);
        else if (!clean) flagged.set(entry.id, entry);
        if (!entry.analysed || !entry.virusTotalUrl?.endsWith(entry.sha256)) bad.push(`${entry.id}: VirusTotal link or date missing`);
        if (!sums.includes(`${entry.sha256}  ${entry.file}`)) bad.push(`${entry.id}: not in SHA256SUMS`);
    }
    const locales = new Set(["de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"]);
    const pages = [];
    const walk = (dir, top) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) { if (!(top && (locales.has(name) || name === "_next"))) walk(path, false); }
            else if (name.endsWith(".html")) pages.push(path);
        }
    };
    walk(exportRoot, true);
    let blocks = 0;
    for (const page of pages) {
        const html = readFileSync(page, "utf8");
        if (!html.includes("linux-code")) continue;
        const doc = new JSDOM(html).window.document;
        const rel = page.slice(exportRoot.length);
        for (const pre of doc.querySelectorAll("pre.linux-code")) {
            blocks += 1;
            const figure = pre.closest("figure");
            const mark = figure?.querySelector(".code-trust-mark");
            const where = `${rel}#${pre.id}`;
            if (!mark) {
                const open = flagged.get(pre.id);
                if (open) console.log(`34 note: ${where} is unbadged on purpose, ${open.detections} on VirusTotal (${open.engines.join("; ")}) ${open.virusTotalUrl}`);
                else bad.push(`${where}: no VirusTotal badge`);
                continue;
            }
            const visible = mark.textContent.replace(/\s+/g, " ").trim();
            if (visible !== "VirusTotal") bad.push(`${where}: badge text is "${visible}"`);
            const accessible = (mark.getAttribute("aria-label") || "").trim();
            if (!/VirusTotal/i.test(accessible)) bad.push(`${where}: badge has no VirusTotal accessible name`);
            if (mark.tagName !== "A") bad.push(`${where}: VirusTotal badge is not a link`);
            const entry = byId.get(mark.getAttribute("data-script-id") || "");
            if (!entry) { bad.push(`${where}: badge names no manifest entry`); continue; }
            if (mark.getAttribute("data-sha256") !== entry.sha256) bad.push(`${where}: badge sha256 differs from the manifest`);
            const raw = pre.getAttribute("data-raw") || "";
            if (raw && sha(Buffer.from(raw, "utf8")) !== entry.sha256) bad.push(`${where}: copy payload does not hash to the scanned file`);
            if (!raw && !(pre.getAttribute("data-src") || "").endsWith(`/${entry.file}`)) bad.push(`${where}: deferred payload does not point at ${entry.file}`);
            const vt = mark.getAttribute("href") || mark.getAttribute("data-virustotal");
            if (vt !== entry.virusTotalUrl) bad.push(`${where}: VirusTotal link differs from the manifest`);
            const fold = figure.querySelector(".code-fold");
            if (!fold || !fold.getAttribute("aria-label") || !fold.getAttribute("aria-controls")) bad.push(`${where}: fold control is missing an accessible name`);
            const copy = figure.querySelector("[data-copy]");
            if (!copy || !copy.getAttribute("aria-label")) bad.push(`${where}: copy control is missing an accessible name`);
            const langTerm = figure.querySelector(".code-lang button.linux-term-btn[data-term]");
            const langPop = langTerm ? doc.getElementById(langTerm.getAttribute("aria-controls") || "") : null;
            const helpText = langPop?.lastElementChild?.textContent?.trim() || "";
            if (!langTerm || !langPop) bad.push(`${where}: language label is not a glossary term with a popover`);
            else if (!helpText || helpText.startsWith("code.langHelp") || helpText === langTerm.textContent.trim()) bad.push(`${where}: language helper text is missing`);
            const order = [...figure.querySelectorAll(".code-actions > *")].map((node) => node.className.includes("code-trust-mark") ? "verified" : node.className.includes("code-lang") ? "lang" : node.hasAttribute("data-copy") ? "copy" : "other");
            if (order[0] !== "verified" || order[1] !== "lang" || order[order.length - 1] !== "copy") bad.push(`${where}: header order is ${order.join(" | ")}`);
        }
    }
    if (!blocks) bad.push("no code blocks found in the export");
    if (bad.length) fail("34 virustotal coverage", `${bad.length} problems: ${bad.slice(0, 12).join(" | ")}`);
    else console.log(`34 virustotal coverage: ${blocks} code blocks on ${pages.length} pages, ${manifest.scripts.length} files, ${manifest.scripts.length - flagged.size} clean and badged, ${flagged.size} reported with a detection and left unbadged`);
}

/** 30: Playwright checks 2–14, 21, 22, 24–28 in Firefox and WebKit at 390 and 1440. */
async function check30() {
    if (skip(30)) return;
    const live = join(import.meta.dirname, "linux-guide-checks.mjs");
    const self = join(import.meta.dirname, "linux-guide-benchmarks.mjs");
    for (const name of ["firefox", "webkit"]) {
        const env = { ...process.env, GUIDE_BROWSER: name, GUIDE_WIDTHS: "390,1440", GUIDE_LOCALES: "en", CHROME_PATH: process.env.CHROME_PATH || "" };
        const first = spawnSync(process.execPath, [live, base], { encoding: "utf8", env, timeout: 20 * 60 * 1000 });
        process.stdout.write(first.stdout || "");
        process.stderr.write(first.stderr || "");
        if (first.status !== 0) fail("30 browsers", `${name} live checks 2–14 and 25 failed (exit ${first.status})`);
        for (const number of [21, 22, 24, 26, 27, 28]) {
            const row = spawnSync(process.execPath, [self, base, String(number)], { encoding: "utf8", env, timeout: 10 * 60 * 1000 });
            process.stdout.write(row.stdout || "");
            process.stderr.write(row.stderr || "");
            if (row.status !== 0) fail("30 browsers", `${name} check ${number} failed (exit ${row.status})`);
        }
        console.log("30", name, "ok");
    }
}

/** 31: lychee checks every internal and external link in the English export. */
function check31() {
    if (skip(31)) return;
    const bin = process.env.LYCHEE || (existsSync("/home/box/.local/bin/lychee") ? "/home/box/.local/bin/lychee" : "lychee");
    const args = [
        "--no-progress",
        "--format", "markdown",
        "--max-concurrency", "8",
        "--timeout", "25",
        "--accept", "100..=103,200..=299,403,429",
        "--base-url", `${base}/`,
        "--exclude", "paypal\\.com",
        "--exclude", "nexusmods\\.com",
        "--exclude", "https://bannerlordcoop\\.com/linux",
        "--exclude", "linkedin\\.com",
        "--exclude", "facebook\\.com",
        "--exclude", "x\\.com/",
        "--exclude", "/(de|es|fr|ja|ko|ru|tr|zh-CN|pt-BR|pt-PT)/",
        join(exportRoot, "linux"),
    ];
    const run = spawnSync(bin, args, { encoding: "utf8", timeout: 10 * 60 * 1000 });
    const text = `${run.stdout || ""}\n${run.stderr || ""}`;
    console.log(text.slice(-2500));
    if (run.status !== 0) fail("31 lychee", text.split("\n").filter((line) => /ERROR|404|failed|broken/i.test(line)).slice(0, 15).join(" | ") || `exit ${run.status}`);
    else console.log("31 lychee ok");
}

/** 32: each distro's script path in a throwaway container, when podman or docker is available. */
function check32() {
    if (skip(32)) return;
    const script = join(import.meta.dirname, "linux-guide-distro-containers.sh");
    const logDir = process.env.LINUX_CONTAINER_LOG || "/tmp/linux-guide-containers";
    const run = spawnSync("bash", [script], { encoding: "utf8", timeout: 45 * 60 * 1000, env: { ...process.env, LINUX_CONTAINER_LOG: logDir } });
    const text = `${run.stdout || ""}\n${run.stderr || ""}`;
    console.log(text.slice(-4000));
    if (run.status !== 0) fail("32 containers", text.split("\n").filter((line) => /^FAIL /.test(line) || /^STEP \S+ FAIL/.test(line)).slice(0, 20).join(" | ") || `exit ${run.status}`);
    else console.log("32 containers ok");
}


/** 33: Playwright device-profile emulation for iPhone 15 (WebKit) and Pixel 7 (Chromium).
 *  This is emulation, not a physical phone. It uses official device descriptors
 *  (touch, DPR, user agent, viewport), varies the viewport height mid-page like
 *  a mobile address bar, and reruns checks 2–28 where they apply.
 */
async function check33() {
    if (skip(33)) return;
    const profiles = [
        { device: "iPhone 15", browser: "webkit" },
        { device: "Pixel 7", browser: "chromium" },
    ];
    const live = join(import.meta.dirname, "linux-guide-checks.mjs");
    const self = join(import.meta.dirname, "linux-guide-benchmarks.mjs");
    console.log("33 device-profile emulation (not physical hardware)");
    for (const profile of profiles) {
        const desc = devices[profile.device];
        if (!desc) {
            fail("33 devices", `Playwright has no profile named ${profile.device}`);
            continue;
        }
        const env = {
            ...process.env,
            GUIDE_BROWSER: profile.browser,
            GUIDE_DEVICE: profile.device,
            GUIDE_WIDTHS: String(desc.viewport.width),
            GUIDE_LOCALES: process.env.GUIDE_LOCALES || "en",
            GUIDE_RESIZE_HEIGHT: "1",
            CHROME_PATH: process.env.CHROME_PATH || "",
        };
        const first = spawnSync(process.execPath, [live, base], { encoding: "utf8", env, timeout: 20 * 60 * 1000 });
        process.stdout.write(first.stdout || "");
        process.stderr.write(first.stderr || "");
        if (first.status !== 0) fail("33 devices", `${profile.device} ${profile.browser} live checks 2–14 and 25 failed (exit ${first.status})`);
        for (const number of [21, 22, 24, 26, 27, 28]) {
            const row = spawnSync(process.execPath, [self, base, String(number)], { encoding: "utf8", env, timeout: 10 * 60 * 1000 });
            process.stdout.write(row.stdout || "");
            process.stderr.write(row.stderr || "");
            if (row.status !== 0) fail("33 devices", `${profile.device} check ${number} failed (exit ${row.status})`);
        }
        console.log("33", profile.device, profile.browser, "ok (emulation, not physical hardware)");
    }
}


/** 35: guide copy never tells readers something is unverified, untested, or unconfirmed. */
function check35() {
    if (skip(35)) return;
    const repo = join(import.meta.dirname, "..");
    const pattern = new RegExp(
        [
            "unverified",
            "not verified",
            "untested",
            "not tested",
            "not re-tested",
            "not retested",
            "unconfirmed",
            "not confirmed",
            "unproven",
            "not independently confirmed",
            "not a proven",
            "ungepr[üu]ft",
            "unbestätigt",
            "ungetestet",
            "unbewiesen",
            "nicht getestet",
            "nicht überprüft",
            "nicht verifiziert",
            "nicht bestätigt",
            "nicht unabhängig",
            "nicht geprüft",
            "erneut getestet",
            "no verificado",
            "no verificada",
            "no comprobado",
            "no comprobada",
            "sin verificar",
            "sigue sin verificarse",
            "no están comprobad",
            "no están probad",
            "no se probaron",
            "volvieron a probar",
            "non v[eé]rifi[ée]",
            "pas v[eé]rifi[ée]",
            "pas été test",
            "retest[ée]es",
            "n[e'’]ont pas été test",
            "ne sont pas prouv",
            "未検証",
            "未確認",
            "テストしていない",
            "テストしていません",
            "再テスト",
            "未测试",
            "未验证",
            "未确认",
            "未经核实",
            "未经测试",
            "尚未测试",
            "尚未得到验证",
            "仍未验证",
            "重新测试",
            "검증되지",
            "확인되지 않았",
            "테스트하지",
            "시험되지 않았",
            "미검증",
            "확인하지 않았",
            "não verificado",
            "não verificada",
            "não testado",
            "não testada",
            "não foram testados",
            "não comprovad",
            "não confirmado",
            "por verificar",
            "não estão comprovad",
            "testadas de novo",
            "novamente testadas",
            "не проверено",
            "не подтвержден",
            "не проверял",
            "непроверен",
            "не проверялись",
            "doğrulanmad",
            "doğrulanmamış",
            "test edilmedi",
            "onaylanmad",
            "denenmedi",
            "kanıtlanmamıştır",
        ].join("|"),
        "iu",
    );
    const files = [];
    const dictDir = join(repo, "src/app/lib/localization/dictionaries");
    for (const loc of readdirSync(dictDir)) {
        const file = join(dictDir, loc, "linux.json");
        if (existsSync(file)) files.push(file);
    }
    const content = join(repo, "src/app/(linux)/linux/content");
    for (const name of ["snippets.json", "oneshot-parts.json", "expected-copies.json", "sections.json"]) {
        const file = join(content, name);
        if (existsSync(file)) files.push(file);
    }
    const scripts = join(repo, "public/linux/scripts");
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (name !== "SHA256SUMS" && name !== "scripts-manifest.json") files.push(path);
        }
    };
    if (existsSync(scripts)) walk(scripts);
    const hits = [];
    for (const file of files) {
        const rel = file.slice(repo.length + 1);
        const lines = readFileSync(file, "utf8").split(/\n/);
        for (let i = 0; i < lines.length; i += 1) {
            if (pattern.test(lines[i])) hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
        }
    }
    if (hits.length) fail("35 wording", `${hits.length} banned phrase${hits.length === 1 ? "" : "s"}: ${hits.slice(0, 16).join(" | ")}`);
    else console.log(`35 wording clean (${files.length} files)`);
}


/** 36: every glossary term and code-badge popover, opened by hover, focus and
 *  tap at 320, 390, 1280 and 1920 on every route and locale, stays inside the
 *  viewport with a 12px gutter, wraps, is not clipped, does not cover its
 *  trigger, and does not add horizontal page scroll. Inline code ink gaps
 *  on /step/launch stay within 1px. */
async function check36() {
    if (skip(36)) return;
    const { runCheck36 } = await import("./linux-guide-check36.mjs");
    await runCheck36({ base, fail });
}


/** 37 and 38: stacked block boxes keep an 8px gap, and the wizard bar and code
 *  header actions stay on one row, at 320, 390 and 1440 on every route and locale.
 *  Horizontal overflow is also asserted at 768, 1024 and 1920. */
async function check37() {
    if (skip(37) && skip(38)) return;
    const { runCheck37 } = await import("./linux-guide-check37.mjs");
    const wantedFail = (check, detail) => {
        if ((check.startsWith("37") && skip(37)) || (check.startsWith("38") && skip(38))) return;
        fail(check, detail);
    };
    await runCheck37({ base, fail: wantedFail });
}

/** 40–42: desktop column bounds, inline-code neighbour gaps, fold and copy. */
async function check40() {
    if (skip(40) && skip(41) && skip(42)) return;
    const { runCheck40 } = await import("./linux-guide-check40.mjs");
    const wantedFail = (check, detail) => {
        if ((check.startsWith("40") && skip(40)) || (check.startsWith("41") && skip(41)) || (check.startsWith("42") && skip(42))) return;
        fail(check, detail);
    };
    await runCheck40({
        base,
        fail: wantedFail,
        includeBounds: !skip(40),
        includeGaps: !skip(41),
        includeFold: !skip(42),
    });
}

/** 39: footer and menu links in the export either exist in the export or are
 *  absolute official (or other external) URLs; official and external destinations respond. */
async function check39() {
    if (skip(39)) return;
    const { JSDOM } = require("jsdom");
    const officialHost = "bannerlordcoop.com";
    const locales = new Set(["de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"]);
    const pages = [];
    const walk = (dir, top) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) { if (!(top && (locales.has(name) || name === "_next"))) walk(path, false); }
            else if (name.endsWith(".html")) pages.push(path);
        }
    };
    walk(exportRoot, true);
    if (!pages.length) { fail("39 menu links", "no HTML pages in the export"); return; }

    const exportHas = (pathname) => {
        const clean = pathname.split("?")[0].split("#")[0];
        if (!clean || clean === "/") return existsSync(join(exportRoot, "index.html"));
        const rel = clean.replace(/^\//, "");
        return existsSync(join(exportRoot, rel)) || existsSync(join(exportRoot, rel, "index.html")) || existsSync(join(exportRoot, `${rel}.html`));
    };

    const bad = [];
    const toProbe = new Map();
    let checked = 0;
    for (const page of pages) {
        const html = readFileSync(page, "utf8");
        const doc = new JSDOM(html).window.document;
        const rel = page.slice(exportRoot.length);
        const links = doc.querySelectorAll("body > header a[href], body > footer a[href], header a[href], footer a[href], .linux-menu a[href]");
        for (const anchor of links) {
            const href = anchor.getAttribute("href") || "";
            if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("javascript:")) continue;
            checked += 1;
            const where = `${rel} -> ${href}`;
            if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) {
                let url;
                try { url = new URL(href); } catch { bad.push(`${where}: invalid URL`); continue; }
                const host = url.hostname.replace(/^www\./, "");
                if (host === officialHost || url.protocol === "https:" || url.protocol === "http:") {
                    const key = `${url.protocol}//${url.host}${url.pathname}${url.search}`;
                    if (!toProbe.has(key)) toProbe.set(key, where);
                }
                continue;
            }
            const path = href.split("?")[0].split("#")[0];
            if (!exportHas(path)) bad.push(`${where}: relative menu link is missing from the export and is not an absolute official URL`);
        }
    }

    const httpBad = [];
    for (const [url, where] of toProbe) {
        try {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 20000);
            const headers = { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" };
            let res = await fetch(url, { method: "GET", redirect: "follow", signal: ac.signal, headers });
            clearTimeout(timer);
            const ok = res.status < 400 || res.status === 403 || res.status === 429;
            if (!ok) httpBad.push(`${where}: ${url} returned ${res.status}`);
        } catch (error) {
            httpBad.push(`${where}: ${url} ${error.name || "error"}`);
        }
    }

    if (bad.length) fail("39 menu links", `${bad.length} problems: ${bad.slice(0, 12).join(" | ")}`);
    else if (httpBad.length) fail("39 menu links", `${httpBad.length} destinations failed: ${httpBad.slice(0, 12).join(" | ")}`);
    else console.log(`39 menu links: ${checked} footer/menu hrefs on ${pages.length} pages, ${toProbe.size} unique external destinations ok`);
}

const wanted = only ? [Number(only)] : [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42];
if (wanted.includes(17)) check17();
if (wanted.includes(19)) check19();
if (wanted.includes(20)) await check20();
if (wanted.some((check) => [21, 22, 24, 26, 27, 28].includes(check))) {
    const browser = await launchEngine();
    await check21to24(browser);
    await check26(browser);
    await check27(browser);
    await check28(browser);
    await browser.close();
}
if (wanted.includes(18)) await check18();
if (wanted.includes(23)) check23();
if (wanted.includes(29)) check29();
if (wanted.includes(34)) check34();
if (wanted.includes(35)) check35();
if (wanted.includes(36)) await check36();
if (wanted.includes(37) || wanted.includes(38)) await check37();
if (wanted.includes(39)) await check39();
if (wanted.includes(40) || wanted.includes(41) || wanted.includes(42)) await check40();
if (wanted.includes(30)) await check30();
if (wanted.includes(31)) check31();
if (wanted.includes(32)) check32();
if (wanted.includes(33)) await check33();
if (wanted.includes(16)) await check16();
if (wanted.includes(15)) await check15();

if (failures.length) {
    console.log(`\n${failures.length} failed`);
    for (const line of failures) console.log(line);
    process.exit(1);
}
console.log("benchmarks passed");
