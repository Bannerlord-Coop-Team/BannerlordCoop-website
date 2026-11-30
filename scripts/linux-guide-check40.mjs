/**
 * Official checks 40, 41 and 42.
 * 40: at 1024, 1440 and 1920, wizard bar buttons stay within the content
 *     column (2px). Next is at most 24rem and at least its text plus
 *     padding (or only as wide as a longer label), Help is at the inner
 *     container's left edge, and Next is at its right edge (2px). The bar
 *     strip may stay full width. The footer column matches the guide column.
 * 41: visible inline-code chips keep at least 0.2em of space from
 *     neighbouring glyphs on both sides, and do not touch surrounding text.
 * 42: collapsible listings start in the right state, hide their body when
 *     folded, show the full listing when opened, and the copy control rests
 *     as a clipboard icon that becomes a check after a successful copy.
 *
 * Usage: node scripts/linux-guide-check40.mjs [baseUrl]
 * GUIDE_BROWSER=chromium|firefox|webkit  GUIDE_LOCALES=en
 */
import { createRequire } from "node:module";
import { inspectChipTypography, inspectColumnBounds, inspectFoldAndCopy } from "./linux-guide-check-layout.mjs";

const require = createRequire(import.meta.url);
const { chromium, firefox, webkit } = require("playwright");
const engines = { chromium, firefox, webkit };

const defaultLocales = ["", "de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"];
const defaultRoutes = ["", "/faq", "/distro", "/checklist", "/script", "/done", "/step/overview", "/step/terminal", "/step/deps", "/step/steam", "/step/download", "/step/configure", "/step/launch", "/step/firewall", "/step/service", "/step/client", "/step/backups"];
const boundViewports = [
    { width: 1024, height: 800 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
];
const typoViewports = [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
];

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

export async function runCheck40({
    base,
    fail,
    locales = process.env.GUIDE_LOCALES === "en" ? [""] : defaultLocales,
    chromePath = process.env.CHROME_PATH || "/usr/bin/google-chrome",
    browserName = process.env.GUIDE_BROWSER || "chromium",
    includeBounds = true,
    includeGaps = true,
    includeFold = true,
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
    // Chromium accepts clipboard grants; WebKit rejects clipboard-write and
    // surfaces that only when the first page opens.
    if (browserName === "chromium") {
        await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: root });
    }
    const page = await context.newPage();
    let boundPages = 0;
    let gapPages = 0;
    let foldPages = 0;

    if (includeBounds) {
        for (const vp of boundViewports) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            for (const locale of locales) {
                for (const route of defaultRoutes) {
                    const path = `${locale ? `/${locale}` : ""}/linux${route}/`;
                    const label = `${vp.width}x${vp.height} ${path}`;
                    const response = await gotoGuide(page, `${root}${path}`);
                    if (!response || response.status() >= 400) {
                        fail("40 column bounds", `${label} status ${response && response.status()}`);
                        continue;
                    }
                    boundPages += 1;
                    const problems = await page.evaluate(inspectColumnBounds, { tol: 2 });
                    for (const item of problems) fail("40 column bounds", `${label}: ${item}`);
                }
            }
        }
        console.log(`40 column bounds (${browserName}): ${boundPages} pages checked at 1024, 1440 and 1920`);
    }

    if (includeGaps) {
        for (const vp of typoViewports) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            for (const locale of locales) {
                for (const route of defaultRoutes) {
                    const path = `${locale ? `/${locale}` : ""}/linux${route}/`;
                    const label = `${vp.width}x${vp.height} ${path}`;
                    const response = await gotoGuide(page, `${root}${path}`);
                    if (!response || response.status() >= 400) {
                        fail("41 chip-gap", `${label} status ${response && response.status()}`);
                        continue;
                    }
                    gapPages += 1;
                    const typo = await page.evaluate(inspectChipTypography, { minEm: 0.2, centreTol: 1 });
                    for (const item of typo.gaps) fail("41 chip-gap", `${label}: ${item}`);
                }
            }
        }
        console.log(`41 chip-gap (${browserName}): ${gapPages} pages checked at 390 and 1440`);
    }

    if (includeFold) {
        const foldRoutes = ["/step/terminal", "/step/deps", "/step/configure", "/step/launch", "/script"];
        const foldLocales = locales.includes("") ? [""] : [locales[0]];
        for (const vp of typoViewports) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            for (const locale of foldLocales) {
                for (const route of foldRoutes) {
                    const path = `${locale ? `/${locale}` : ""}/linux${route}/`;
                    const label = `${vp.width}x${vp.height} ${path}`;
                    const response = await gotoGuide(page, `${root}${path}`);
                    if (!response || response.status() >= 400) {
                        fail("42 fold-copy", `${label} status ${response && response.status()}`);
                        continue;
                    }
                    foldPages += 1;
                    const initial = await page.evaluate(inspectFoldAndCopy);
                    for (const item of initial.problems) fail("42 fold-copy", `${label}: ${item}`);
                    if (!initial.figures) continue;

                    const foldResult = await page.evaluate(() => {
                        const visible = (el) => {
                            const box = el.getBoundingClientRect();
                            return box.width > 1 && box.height > 1 && getComputedStyle(el).display !== "none";
                        };
                        const bodyVisible = (figure) => {
                            const body = figure.querySelector(".code-body");
                            if (!body) return false;
                            const cs = getComputedStyle(body);
                            return cs.display !== "none" && body.getBoundingClientRect().height > 1;
                        };
                        const figures = [...document.querySelectorAll("figure")].filter((el) => el.querySelector(".code-fold") && visible(el));
                        const problems = [];
                        const target = figures.find((el) => el.hasAttribute("data-collapsed")) || figures[0];
                        if (target) {
                            const btn = target.querySelector(".code-fold");
                            const startedCollapsed = target.hasAttribute("data-collapsed");
                            btn.click();
                            if (startedCollapsed) {
                                if (target.hasAttribute("data-collapsed") || btn.getAttribute("aria-expanded") !== "true" || !bodyVisible(target)) {
                                    problems.push("collapsing control did not fully open the listing");
                                }
                            } else if (!target.hasAttribute("data-collapsed") || btn.getAttribute("aria-expanded") !== "false" || bodyVisible(target)) {
                                problems.push("an open listing did not collapse");
                            }
                            btn.click();
                            if (startedCollapsed) {
                                if (!target.hasAttribute("data-collapsed") || btn.getAttribute("aria-expanded") !== "false" || bodyVisible(target)) {
                                    problems.push("fold control did not fully hide the listing again");
                                }
                            } else if (target.hasAttribute("data-collapsed") || btn.getAttribute("aria-expanded") !== "true" || !bodyVisible(target)) {
                                problems.push("fold control did not restore the open listing");
                            }
                        }
                        return problems;
                    });
                    for (const item of foldResult) fail("42 fold-copy", `${label}: ${item}`);

                    const copy = page.locator("figure .code-copy, figure [data-copy]").locator("visible=true").first();
                    if (await copy.count()) {
                        const reset = Number(await copy.getAttribute("data-reset-ok")) || 1500;
                        await copy.scrollIntoViewIfNeeded();
                        await copy.click();
                        const copied = await page.waitForFunction((el) => el.getAttribute("data-state") === "copied", await copy.elementHandle(), { timeout: 2000 }).catch(() => null);
                        if (!copied) fail("42 fold-copy", `${label}: copy control did not enter the copied state`);
                        else {
                            await page.waitForFunction((el) => {
                                const ok = el.querySelector(".code-copy-ok");
                                const idle = el.querySelector(".code-copy-idle");
                                return ok && idle && Number(getComputedStyle(ok).opacity) > 0.9 && Number(getComputedStyle(idle).opacity) < 0.15;
                            }, await copy.elementHandle(), { timeout: 1000 }).catch(() => null);
                            const icon = await copy.evaluate((el) => {
                                const idle = el.querySelector(".code-copy-idle");
                                const ok = el.querySelector(".code-copy-ok");
                                const live = el.querySelector(".code-copy-live");
                                return {
                                    idle: idle ? Number(getComputedStyle(idle).opacity) : -1,
                                    ok: ok ? Number(getComputedStyle(ok).opacity) : -1,
                                    live: (live?.textContent || "").trim(),
                                    label: (el.getAttribute("aria-label") || "").trim(),
                                };
                            });
                            if (icon.ok < 0.85 || icon.idle > 0.15) fail("42 fold-copy", `${label}: copy icon did not morph to the check (idle ${icon.idle}, ok ${icon.ok})`);
                            if (!icon.live) fail("42 fold-copy", `${label}: copy live region was empty after a successful copy`);
                            await page.waitForTimeout(reset + 250);
                            const rest = await copy.evaluate((el) => el.getAttribute("data-state") || "");
                            if (rest === "copied") fail("42 fold-copy", `${label}: copy control stayed in the copied state after ${reset}ms`);
                        }
                    }

                    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
                    await page.waitForTimeout(40);
                    const stillClosed = await page.evaluate(() => [...document.querySelectorAll("figure[data-collapsed]")].filter((el) => {
                        const box = el.getBoundingClientRect();
                        return box.width > 1 && box.height > 1 && getComputedStyle(el).display !== "none";
                    }).length);
                    if (stillClosed) fail("42 fold-copy", `${label}: beforeprint left ${stillClosed} visible listing(s) collapsed`);
                }
            }
        }
        console.log(`42 fold-copy (${browserName}): ${foldPages} pages checked`);
    }

    await browser.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const failures = [];
    const fail = (check, detail) => {
        failures.push(`${check}: ${detail}`);
        console.log("FAIL", check, detail);
    };
    await runCheck40({ base: process.argv[2], fail });
    if (failures.length) {
        console.log(`\n${failures.length} failed`);
        process.exit(1);
    }
    console.log("checks 40, 41 and 42 passed");
}
