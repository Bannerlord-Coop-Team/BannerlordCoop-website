/**
 * Official check 36: every definition-term and language-badge popover stays
 * fully on screen, inline-code ink padding stays even, and a chip's
 * background box is vertically centred on the surrounding text's x-height
 * or cap centre (within 1px), including in step-card titles.
 *
 * Usage from the benchmarks runner, or:
 *   node scripts/linux-guide-check36.mjs [baseUrl] [--inject-bug]
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectChipTypography } from "./linux-guide-check-layout.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const defaultLocales = ["", "de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"];
const defaultRoutes = ["", "/faq", "/distro", "/checklist", "/script", "/done", "/step/overview", "/step/terminal", "/step/deps", "/step/steam", "/step/download", "/step/configure", "/step/launch", "/step/firewall", "/step/service", "/step/client", "/step/backups"];
const defaultViewports = [
    { width: 320, height: 844 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
    { width: 1920, height: 1080 },
];
const GUTTER = 12;

function guideHref(href) {
    const [path, query] = href.split("?");
    if (path.endsWith("/") || /\.[A-Za-z0-9]+$/.test(path)) return href;
    return query ? `${path}/?${query}` : `${path}/`;
}

async function gotoGuide(page, href) {
    let response = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
        response = await page.goto(guideHref(href), { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => null);
        if (response && response.status() < 400) {
            await page.waitForFunction(() => document.documentElement.classList.contains("linux-ready"), { timeout: 15000 }).catch(() => null);
            return response;
        }
        await page.waitForTimeout(250 * attempt);
    }
    return response;
}

const injectBugScript = `(() => {
    const style = document.createElement("style");
    style.setAttribute("data-check36-inject", "1");
    style.textContent = "[popover],[popover]:popover-open{white-space:nowrap!important;max-width:none!important;width:max-content!important;overflow:hidden!important;overflow-wrap:normal!important;word-break:normal!important}";
    document.documentElement.appendChild(style);
    const breakOpen = (pop) => {
        if (!pop || !pop.style) return;
        pop.style.setProperty("white-space", "nowrap", "important");
        pop.style.setProperty("max-width", "none", "important");
        pop.style.setProperty("width", "max-content", "important");
        pop.style.setProperty("overflow", "hidden", "important");
        pop.style.setProperty("overflow-wrap", "normal", "important");
        const width = pop.offsetWidth;
        pop.style.setProperty("left", Math.max(0, window.innerWidth - Math.min(40, width)) + "px", "important");
    };
    const hook = (e) => {
        const pop = e.target;
        if (!pop || !pop.matches || !pop.matches("[popover]")) return;
        if (e.newState && e.newState !== "open") return;
        breakOpen(pop);
        requestAnimationFrame(() => breakOpen(pop));
        setTimeout(() => breakOpen(pop), 20);
    };
    document.addEventListener("toggle", hook, true);
    document.addEventListener("beforetoggle", hook, true);
})()`;

function analyzeInkPng(path, dsf = 3) {
    const py = `
from PIL import Image
im = Image.open(${JSON.stringify(path)}).convert("RGB")
w, h = im.size
px = im.load()
def is_mag(c):
    return c[0] > 200 and c[2] > 200 and c[1] < 80
def is_ink(c):
    return (c[0] + c[1] + c[2]) > 300 and not is_mag(c)
def row_border(y):
    return sum(1 for x in range(w) if is_mag(px[x, y])) > w * 0.5
borders = [y for y in range(h) if row_border(y)]
if len(borders) < 2:
    raise SystemExit("no-border")
bands, start, prev = [], borders[0], borders[0]
for y in borders[1:]:
    if y == prev + 1:
        prev = y
    else:
        bands.append((start, prev)); start = prev = y
bands.append((start, prev))
inner_top = bands[0][1] + 1
inner_bot = bands[-1][0] - 1
def col_border(x):
    span = inner_bot - inner_top + 1
    return sum(1 for y in range(inner_top, inner_bot + 1) if is_mag(px[x, y])) > span * 0.5
left = 0
while left < w and col_border(left):
    left += 1
right = w - 1
while right >= 0 and col_border(right):
    right -= 1
def row_ink(y):
    return sum(1 for x in range(left, right + 1) if is_ink(px[x, y]))
ink = [y for y in range(inner_top, inner_bot + 1) if row_ink(y) >= 3]
if not ink:
    raise SystemExit("no-ink")
gt = ink[0] - inner_top
gb = inner_bot - ink[-1]
dsf = ${dsf}
print(f"{gt/dsf:.4f} {gb/dsf:.4f} {abs(gt-gb)/dsf:.4f}")
`;
    const run = spawnSync("python3", ["-c", py], { encoding: "utf8" });
    if (run.status !== 0) return { error: (run.stderr || run.stdout || "ink measure failed").trim() };
    const [top, bot, diff] = run.stdout.trim().split(/\s+/).map(Number);
    return { gapTop: top, gapBot: bot, diff };
}


/** In-page: open every visible term and language-badge popover by hover, focus and tap and
 *  return placement failures. Runs inside the browser so a full locale pass
 *  stays within a few minutes. */
async function inspectPage({ methods, injectBug, gutter }) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const visible = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
    };
    const popFor = (button) => {
        const id = button.getAttribute("aria-controls") || button.getAttribute("popovertarget");
        return id ? document.getElementById(id) : null;
    };
    const closeAll = () => {
        document.querySelectorAll("[popover]:popover-open").forEach((pop) => {
            try { pop.hidePopover(); } catch (e) { /* already closed */ }
        });
        const active = document.activeElement;
        if (active && active !== document.body && active.blur) active.blur();
    };
    const breakOpen = (pop) => {
        if (!pop || !pop.style) return;
        pop.style.setProperty("white-space", "nowrap", "important");
        pop.style.setProperty("max-width", "none", "important");
        pop.style.setProperty("width", "max-content", "important");
        pop.style.setProperty("overflow", "hidden", "important");
        pop.style.setProperty("overflow-wrap", "normal", "important");
        pop.style.setProperty("left", Math.max(0, window.innerWidth - 40) + "px", "important");
    };
    const openBy = (button, method) => {
        button.scrollIntoView({ block: "center", inline: "nearest" });
        if (method === "hover") {
            const opts = { bubbles: true, cancelable: true, pointerType: "mouse", isPrimary: true, pointerId: 1 };
            button.dispatchEvent(new PointerEvent("pointerover", opts));
            button.dispatchEvent(new PointerEvent("pointerenter", opts));
            button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, cancelable: true }));
        } else if (method === "focus") {
            button.focus({ preventScroll: false });
        } else {
            button.click();
        }
    };
    const isOpen = (button) => {
        const pop = popFor(button);
        return !!(pop && pop.matches(":popover-open"));
    };
    const measure = (button) => {
        const pop = popFor(button);
        if (!pop || !pop.matches(":popover-open")) return { closed: true, problems: ["did not open"] };
        const cs = getComputedStyle(pop);
        const box = pop.getBoundingClientRect();
        const trigger = button.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const problems = [];
        if (box.left < gutter - 0.5) problems.push(`left ${box.left.toFixed(1)} < ${gutter} gutter`);
        if (box.top < gutter - 0.5) problems.push(`top ${box.top.toFixed(1)} < ${gutter} gutter`);
        if (box.right > vw - gutter + 0.5) problems.push(`right ${box.right.toFixed(1)} > ${vw - gutter} gutter`);
        if (box.bottom > vh - gutter + 0.5) {
            const tall = pop.scrollHeight > vh - gutter * 2 - 1;
            if (!(tall && Math.abs(box.top - gutter) < 1 && cs.overflowY === "auto")) {
                problems.push(`bottom ${box.bottom.toFixed(1)} > ${vh - gutter} gutter`);
            }
        }
        if (cs.whiteSpace === "nowrap") problems.push("white-space: nowrap");
        if (pop.scrollWidth > pop.clientWidth + 1) problems.push(`clipped-x scrollWidth ${pop.scrollWidth}>${pop.clientWidth}`);
        if (pop.scrollHeight > pop.clientHeight + 1 && (cs.overflowY === "hidden" || cs.overflow === "hidden")) {
            problems.push(`clipped-y scrollHeight ${pop.scrollHeight}>${pop.clientHeight} overflow hidden`);
        }
        const overlapW = Math.min(box.right, trigger.right) - Math.max(box.left, trigger.left);
        const overlapH = Math.min(box.bottom, trigger.bottom) - Math.max(box.top, trigger.top);
        if (overlapW > 1 && overlapH > 1) problems.push(`covers trigger ${Math.round(overlapW)}x${Math.round(overlapH)}`);
        let ancestor = pop.parentElement;
        while (ancestor && ancestor !== document.documentElement) {
            const acs = getComputedStyle(ancestor);
            const containing = acs.transform !== "none" || acs.filter !== "none" || acs.willChange.includes("transform") || acs.contain.includes("paint");
            if (containing) {
                const ar = ancestor.getBoundingClientRect();
                if (box.left < ar.left - 0.5 || box.top < ar.top - 0.5 || box.right > ar.right + 0.5 || box.bottom > ar.bottom + 0.5) {
                    problems.push(`ancestor-clip ${ancestor.tagName}.${String(ancestor.className).slice(0, 40)}`);
                    break;
                }
            }
            ancestor = ancestor.parentElement;
        }
        const se = document.scrollingElement || document.documentElement;
        const scrollW = Math.max(se.scrollWidth, document.documentElement.scrollWidth);
        const before = Number(document.documentElement.dataset.check36ScrollW || vw);
        if (scrollW > Math.max(before, vw) + 2) problems.push(`page horizontal scroll ${scrollW}>${vw} (before ${before})`);
        return { closed: false, problems, box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom } };
    };

    document.querySelectorAll("details").forEach((el) => { el.open = true; });
    const se = document.scrollingElement || document.documentElement;
    document.documentElement.dataset.check36ScrollW = String(Math.max(se.scrollWidth, document.documentElement.scrollWidth));

    const triggers = [...document.querySelectorAll("button.linux-term-btn[data-term]")];
    const failures = [];
    let opened = 0;
    let triggerCount = 0;
    for (const button of triggers) {
        if (!visible(button)) continue;
        triggerCount += 1;
        const kind = button.classList.contains("code-trust-mark") ? "badge" : "term";
        const name = (button.getAttribute("data-term") || button.getAttribute("data-script-id") || button.textContent || "").trim().slice(0, 48) || "(unnamed)";
        for (const method of methods) {
            if (kind === "badge" && method === "hover") continue;
            closeAll();
            openBy(button, method);
            await frames();
            if (!isOpen(button)) {
                const pop = popFor(button);
                if (pop && pop.showPopover && (method === "tap" || method === "focus")) {
                    try { pop.showPopover(); } catch (e) { /* already open */ }
                    await frames();
                }
            }
            if (!isOpen(button)) {
                failures.push({ method, kind, name, problems: ["did not open"] });
                closeAll();
                continue;
            }
            if (injectBug) {
                breakOpen(popFor(button));
                await sleep(20);
                breakOpen(popFor(button));
            } else {
                const pop = popFor(button);
                const box = pop.getBoundingClientRect();
                if (box.left < 1 && box.top < 1) {
                    window.scrollBy(0, 1);
                    window.scrollBy(0, -1);
                    await frames();
                }
            }
            opened += 1;
            const result = measure(button);
            if (result.problems.length) failures.push({ method, kind, name, problems: result.problems });
            closeAll();
        }
    }
    return { opened, triggerCount, failures };
}

export async function runCheck36({
    base,
    fail,
    injectBug = false,
    locales = process.env.GUIDE_LOCALES === "en" ? [""] : defaultLocales,
    viewports = defaultViewports,
    routes = defaultRoutes,
    methods = ["hover", "focus", "tap"],
    includeInk = true,
    chromePath = process.env.CHROME_PATH || "/usr/bin/google-chrome",
} = {}) {
    const root = String(base || "http://127.0.0.1:8748").replace(/\/$/, "");
    const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox"],
        executablePath: chromePath,
    });
    const context = await browser.newContext({ hasTouch: true });
    await context.addCookies([{ name: "blc-distro-v1", value: "ubuntu", url: root }]);
    const page = await context.newPage();
    let opened = 0;
    let pagesWithTerms = 0;

    for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const locale of locales) {
            for (const route of routes) {
                const path = `${locale ? `/${locale}` : ""}/linux${route}/`;
                const label = `${vp.width}x${vp.height} ${path}`;
                const response = await gotoGuide(page, `${root}${path}`);
                if (!response || response.status() >= 400) {
                    fail("36 popovers", `${label} status ${response && response.status()}`);
                    continue;
                }
                if (injectBug) await page.evaluate(injectBugScript);
                const findings = await page.evaluate(inspectPage, { methods, injectBug, gutter: GUTTER });
                if (findings.triggerCount) pagesWithTerms += 1;
                opened += findings.opened;
                for (const row of findings.failures) {
                    fail("36 popovers", `${label} ${row.method} ${row.kind} ${row.name}: ${row.problems.join("; ")}`);
                }
                if (!injectBug) {
                    const typo = await page.evaluate(inspectChipTypography, { minEm: 0.2, centreTol: 1 });
                    for (const item of typo.vertical) fail("36 inline-code", `${label}: ${item}`);
                }
            }
        }
    }

    if (includeInk && !injectBug) {
        const dsf = 3;
        const tmp = join(tmpdir(), "linux-check36-ink");
        mkdirSync(tmp, { recursive: true });
        const inkContext = await browser.newContext({
            hasTouch: true,
            deviceScaleFactor: dsf,
        });
        await inkContext.addCookies([{ name: "blc-distro-v1", value: "ubuntu", url: root }]);
        for (const vp of viewports) {
            const inkPage = await inkContext.newPage();
            await inkPage.setViewportSize({ width: vp.width, height: vp.height });
            const response = await gotoGuide(inkPage, `${root}/linux/step/launch/`);
            if (!response || response.status() >= 400) {
                fail("36 inline-code", `launch @${vp.width} status ${response && response.status()}`);
                await inkPage.close();
                continue;
            }
            const loc = inkPage.locator("code.font-mono", { hasText: "[DedicatedServer] SERVING" }).first();
            if (!(await loc.count())) {
                fail("36 inline-code", `launch @${vp.width} missing [DedicatedServer] SERVING chip`);
                await inkPage.close();
                continue;
            }
            await loc.scrollIntoViewIfNeeded();
            await loc.evaluate((el) => {
                el.style.setProperty("white-space", "nowrap", "important");
                el.style.setProperty("background", "#1a1b18", "important");
                el.style.setProperty("color", "#f4f0e6", "important");
                el.style.setProperty("border", "1px solid #ff00ff", "important");
                el.style.setProperty("border-radius", "0", "important");
                el.style.setProperty("box-shadow", "none", "important");
            });
            const shot = join(tmp, `ink-${vp.width}.png`);
            await loc.screenshot({ path: shot, type: "png" });
            const ink = analyzeInkPng(shot, dsf);
            if (ink.error) fail("36 inline-code", `launch @${vp.width} ${ink.error}`);
            else if (!(ink.diff <= 1 + 1e-9 && Math.min(ink.gapTop, ink.gapBot) >= 0.5 - 1e-9)) {
                fail("36 inline-code", `launch @${vp.width} ink gaps ${ink.gapTop.toFixed(2)} vs ${ink.gapBot.toFixed(2)} css (diff ${ink.diff.toFixed(2)})`);
            } else {
                console.log("36 inline-code", `${vp.width}x${vp.height}`, `top ${ink.gapTop.toFixed(2)} bot ${ink.gapBot.toFixed(2)} diff ${ink.diff.toFixed(2)}`);
            }
            if (!ink.error && ink.diff <= 1 + 1e-9 && Math.min(ink.gapTop, ink.gapBot) >= 0.5 - 1e-9) {
                try { unlinkSync(shot); } catch (e) { /* ignore */ }
            }
            await inkPage.close();
        }
        await inkContext.close();
    }

    await context.close();
    await browser.close();
    console.log(`36 popovers opened ${opened} on ${pagesWithTerms} pages with terms; injectBug=${injectBug}`);
    return { opened, pagesWithTerms };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1] && process.argv[1].endsWith("linux-guide-check36.mjs")) {
    const args = process.argv.slice(2);
    const injectBug = args.includes("--inject-bug");
    const typographyOnly = args.includes("--typography-only");
    const base = args.find((a) => !a.startsWith("--")) || "http://127.0.0.1:8748";
    const failures = [];
    const fail = (check, detail) => {
        failures.push(`${check}: ${detail}`);
        console.log("FAIL", check, detail);
    };
    const locales = process.env.GUIDE_LOCALES === "en" || injectBug || typographyOnly ? [""] : defaultLocales;
    const routes = injectBug ? ["/step/launch", "/checklist"] : typographyOnly ? ["/step/overview", "/step/launch", "/faq"] : defaultRoutes;
    const viewports = injectBug ? [{ width: 390, height: 844 }] : typographyOnly ? [{ width: 390, height: 844 }, { width: 1440, height: 900 }] : defaultViewports;
    await runCheck36({
        base,
        fail,
        injectBug,
        locales,
        routes,
        viewports,
        methods: injectBug ? ["tap"] : typographyOnly ? [] : ["hover", "focus", "tap"],
        includeInk: !injectBug,
    });
    if (failures.length) {
        console.log(`\n${failures.length} failed`);
        process.exit(1);
    }
    console.log("36 passed");
}
