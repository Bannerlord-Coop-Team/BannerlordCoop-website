/**
 * Official checks 37 and 38.
 * 37: vertically adjacent callouts, figures and details have at least an 8px
 *     gap and do not share or overlap borders, at 320, 390 and 1440, on every
 *     route and locale.
 * 38: the wizard bar stays on one row and code-header actions stay on one row
 *     at 320 and 390 (also checked at 1440), on every route and locale.
 *     Horizontal page overflow is also asserted at 768, 1024 and 1920.
 *
 * Usage from the benchmarks runner, or:
 *   node scripts/linux-guide-check37.mjs [baseUrl]
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, firefox, webkit } = require("playwright");
const engines = { chromium, firefox, webkit };

const defaultLocales = ["", "de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"];
const defaultRoutes = ["", "/faq", "/distro", "/checklist", "/script", "/done", "/step/overview", "/step/terminal", "/step/deps", "/step/steam", "/step/download", "/step/configure", "/step/launch", "/step/firewall", "/step/service", "/step/client", "/step/backups"];
const defaultViewports = [
    { width: 320, height: 844 },
    { width: 390, height: 844 },
    { width: 768, height: 900 },
    { width: 1024, height: 800 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
];
const gapRowWidths = new Set([320, 390, 1440]);
const MIN_GAP = 8;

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

function inspectLayout({ minGap = 8 } = {}) {
    const problems = [];
    document.querySelectorAll("details").forEach((el) => { el.open = true; });
    const se = document.scrollingElement || document.documentElement;
    if (Math.max(se.scrollWidth, document.documentElement.scrollWidth) > innerWidth + 2) {
        problems.push(`page horizontal scroll ${Math.max(se.scrollWidth, document.documentElement.scrollWidth)}>${innerWidth}`);
    }

    const nodes = [...document.querySelectorAll(".linux-note, .linux-callout, figure.linux-glass, details.linux-glass, details.linux-stage")].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && getComputedStyle(el).display !== "none";
    });
    const unique = nodes.filter((el) => !nodes.some((other) => other !== el && other.contains(el)));
    const boxes = unique.map((el) => {
        const box = el.getBoundingClientRect();
        const name = (el.id || el.getAttribute("class") || el.tagName).toString().slice(0, 60);
        return { name, top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    });

    for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i];
            const b = boxes[j];
            const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            if (overlapX <= 2) continue;
            const upper = a.top <= b.top ? a : b;
            const lower = upper === a ? b : a;
            const between = boxes.some((c) => {
                if (c === a || c === b) return false;
                const ox = Math.min(c.right, upper.right, lower.right) - Math.max(c.left, upper.left, lower.left);
                if (ox <= 2) return false;
                return c.top >= upper.bottom - 1 && c.top < lower.top - 1;
            });
            if (between) continue;
            const gap = lower.top - upper.bottom;
            if (gap < minGap - 0.5) {
                problems.push(`gap ${gap.toFixed(1)}px (< ${minGap}px) between ${upper.name} and ${lower.name}`);
            }
        }
    }

    const bar = document.querySelector(".linux-wizard-bar");
    if (bar && bar.getClientRects().length) {
        const buttons = [...bar.querySelectorAll("a, button")].filter((el) => el.getClientRects().length);
        if (buttons.length) {
            const tops = buttons.map((el) => el.getBoundingClientRect().top);
            const spread = Math.max(...tops) - Math.min(...tops);
            if (spread > 1.5) problems.push(`wizard bar wraps (top spread ${spread.toFixed(1)}px)`);
            for (const el of buttons) {
                const box = el.getBoundingClientRect();
                if (box.height + 0.5 < 44) problems.push(`wizard target height ${box.height.toFixed(1)}px < 44`);
                if (box.right > innerWidth + 1 || box.left < -1) problems.push(`wizard button overflows the viewport`);
            }
        }
    }

    for (const actions of document.querySelectorAll(".code-actions")) {
        if (!actions.getClientRects().length) continue;
        const items = [...actions.children].filter((el) => el.getClientRects().length);
        if (items.length < 2) continue;
        const tops = items.map((el) => el.getBoundingClientRect().top);
        const spread = Math.max(...tops) - Math.min(...tops);
        if (spread > 1.5) {
            const figure = actions.closest("figure");
            problems.push(`code actions wrap in ${figure?.querySelector(".code-bar-title")?.textContent?.trim()?.slice(0, 40) || "listing"} (top spread ${spread.toFixed(1)}px)`);
        }
    }

    return problems;
}

export async function runCheck37({
    base,
    fail,
    locales = process.env.GUIDE_LOCALES === "en" ? [""] : defaultLocales,
    viewports = defaultViewports,
    routes = defaultRoutes,
    chromePath = process.env.CHROME_PATH || "/usr/bin/google-chrome",
    browserName = process.env.GUIDE_BROWSER || "chromium",
} = {}) {
    const root = String(base || "http://127.0.0.1:8748").replace(/\/$/, "");
    const engine = engines[browserName];
    if (!engine) throw new Error(`Unknown GUIDE_BROWSER: ${browserName}`);
    const launch = { headless: true };
    if (browserName === "chromium") {
        launch.args = ["--no-sandbox"];
        if (chromePath) launch.executablePath = chromePath;
    }
    const browser = await engine.launch(launch);
    const context = await browser.newContext({ hasTouch: true });
    await context.addCookies([{ name: "blc-distro-v1", value: "ubuntu", url: root }]);
    const page = await context.newPage();
    let pages = 0;
    let spaced = 0;
    let rows = 0;

    for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const locale of locales) {
            for (const route of routes) {
                const path = `${locale ? `/${locale}` : ""}/linux${route}/`;
                const label = `${vp.width}x${vp.height} ${path}`;
                const response = await gotoGuide(page, `${root}${path}`);
                if (!response || response.status() >= 400) {
                    fail("37 spacing", `${label} status ${response && response.status()}`);
                    continue;
                }
                pages += 1;
                const problems = await page.evaluate(inspectLayout, { minGap: MIN_GAP });
                const overflowProblems = problems.filter((item) => item.includes("horizontal scroll"));
                const gapProblems = problems.filter((item) => item.startsWith("gap "));
                const rowProblems = problems.filter((item) => !overflowProblems.includes(item) && !gapProblems.includes(item));
                for (const item of overflowProblems) fail("37 spacing", `${label}: ${item}`);
                if (gapRowWidths.has(vp.width)) {
                    if (!gapProblems.length && !overflowProblems.length) spaced += 1;
                    for (const item of gapProblems) fail("37 spacing", `${label}: ${item}`);
                    if (!rowProblems.length) rows += 1;
                    for (const item of rowProblems) fail("38 single-row", `${label}: ${item}`);
                }
            }
        }
    }

    await browser.close();
    console.log(`37 spacing (${browserName}): ${spaced}/${pages} pages clear of tight or overlapping block boxes`);
    console.log(`38 single-row (${browserName}): ${rows} viewport/page combinations kept the wizard bar and code actions on one row`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const failures = [];
    const fail = (check, detail) => {
        failures.push(`${check}: ${detail}`);
        console.log("FAIL", check, detail);
    };
    await runCheck37({ base: process.argv[2], fail });
    if (failures.length) {
        console.log(`\n${failures.length} failed`);
        process.exit(1);
    }
    console.log("check 37 and 38 passed");
}
