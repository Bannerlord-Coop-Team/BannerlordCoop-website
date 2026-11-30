/**
 * Shared layout probes for official checks 36 (typography), 37 (overflow),
 * 40 (column bounds), and 41 (chip gaps). Each function is safe to pass to
 * page.evaluate.
 */

export function inspectChipTypography({ minEm = 0.2, centreTol = 1 } = {}) {
    const problems = { vertical: [], gaps: [] };
    const range = document.createRange();

    function baselineOf(code) {
        const hook = document.createElement("span");
        hook.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline;padding:0;border:0;margin:0";
        code.parentNode.insertBefore(hook, code);
        const top = hook.getBoundingClientRect().top;
        hook.remove();
        return top;
    }

    function hostFont(code) {
        const host = code.closest("li, p, dd, dt, h1, h2, h3, h4, td, th, figcaption, label, .linux-note, .linux-callout, blockquote") || code.parentElement;
        return getComputedStyle(host).font;
    }

    function nearestGlyph(code, side) {
        const rects = [...code.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        if (!rects.length) return null;
        const edge = side === "left" ? rects[0] : rects[rects.length - 1];
        const parent = code.closest("li, p, dd, dt, h1, h2, h3, h4, td, th, figcaption, label, .linux-note, .linux-callout, blockquote, .wizard-copy, .linux-guide") || code.parentElement;
        if (!parent) return null;
        const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
        let best = null;
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (code.contains(node)) continue;
            const text = node.textContent || "";
            for (let i = 0; i < text.length; i += 1) {
                if (/\s/.test(text[i])) continue;
                range.setStart(node, i);
                range.setEnd(node, i + 1);
                const r = range.getBoundingClientRect();
                if (r.width < 0.05 || r.height < 0.05) continue;
                if (r.bottom < edge.top + 1 || r.top > edge.bottom - 1) continue;
                if (side === "left") {
                    if (r.right <= edge.left + 1.5) {
                        if (!best || r.right > best.edge) best = { ch: text[i], gap: edge.left - r.right, edge: r.right };
                    }
                } else if (r.left >= edge.right - 1.5) {
                    if (!best || r.left < best.edge) best = { ch: text[i], gap: r.left - edge.right, edge: r.left };
                }
            }
        }
        return best;
    }

    const chips = [...document.querySelectorAll(".linux-guide code:not(.linux-code code)")].filter((el) => el.getClientRects().length);
    const canvas = document.createElement("canvas").getContext("2d");

    for (const code of chips) {
        const label = (code.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40) || "chip";
        const inTitle = Boolean(code.closest("ol.step-cards > li") && !code.closest(".step-follow"));
        const box = code.getBoundingClientRect();
        const lineBoxes = [...code.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        const fsChip = parseFloat(getComputedStyle(code).fontSize) || 16;
        const singleLine = lineBoxes.length <= 1 && box.height <= fsChip * 1.8 + 6;
        const mid = (box.top + box.bottom) / 2;
        const baseline = baselineOf(code);
        canvas.font = hostFont(code);
        const mx = canvas.measureText("x");
        const mH = canvas.measureText("H");
        const xCentre = baseline - (mx.actualBoundingBoxAscent || 0) / 2 + (mx.actualBoundingBoxDescent || 0) / 2;
        const capCentre = baseline - (mH.actualBoundingBoxAscent || 0) / 2 + (mH.actualBoundingBoxDescent || 0) / 2;
        const onSameLine = baseline >= box.top - 1 && baseline <= box.bottom + 1;
        const nearest = Math.min(Math.abs(mid - xCentre), Math.abs(mid - capCentre));
        if (singleLine && onSameLine && !(nearest <= centreTol + 1e-9)) {
            const where = inTitle ? "step title" : "prose";
            problems.vertical.push(`${where} \`${label}\` box centre is ${nearest.toFixed(2)}px from x-height/cap centre (limit ${centreTol}px)`);
        }

        const fs = parseFloat(getComputedStyle(code).fontSize) || 16;
        const minGap = minEm * fs;
        for (const side of ["left", "right"]) {
            const neighbor = nearestGlyph(code, side);
            if (!neighbor) continue;
            if (neighbor.gap < minGap - 0.5) {
                problems.gaps.push(`\`${label}\` ${side} gap ${neighbor.gap.toFixed(2)}px to ${JSON.stringify(neighbor.ch)} (< ${minGap.toFixed(2)}px / ${minEm}em)`);
            }
        }
    }
    return { chips: chips.length, vertical: problems.vertical, gaps: problems.gaps };
}

export function inspectColumnBounds({ tol = 2 } = {}) {
    const problems = [];
    const content = document.querySelector(".linux-guide .wizard-copy.site-container, .linux-guide .site-container.py-12, .linux-guide .site-container, main .site-container");
    if (!content) {
        problems.push("no content column (.site-container) found");
        return problems;
    }
    const col = content.getBoundingClientRect();
    const footerCol = document.querySelector("footer .site-container");
    if (footerCol) {
        const box = footerCol.getBoundingClientRect();
        if (Math.abs(box.left - col.left) > tol || Math.abs(box.right - col.right) > tol) {
            problems.push(`footer column ${box.left.toFixed(1)}–${box.right.toFixed(1)} vs content ${col.left.toFixed(1)}–${col.right.toFixed(1)}`);
        }
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const cap = 24 * rem;
    const measureTextWidth = (el, text) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;left:-9999px;top:0;white-space:nowrap;visibility:hidden;font:${cs.font};letter-spacing:${cs.letterSpacing};text-transform:${cs.textTransform};`;
        probe.textContent = text;
        document.body.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
    };
    const bar = document.querySelector(".linux-wizard-bar");
    if (bar && bar.getClientRects().length) {
        const buttons = [...bar.querySelectorAll("a, button")].filter((el) => el.getClientRects().length);
        for (const el of buttons) {
            const box = el.getBoundingClientRect();
            const name = (el.getAttribute("aria-label") || el.textContent || "button").replace(/\s+/g, " ").trim().slice(0, 40);
            if (box.left < col.left - tol) problems.push(`wizard “${name}” left ${box.left.toFixed(1)} is outside the column ${col.left.toFixed(1)}`);
            if (box.right > col.right + tol) problems.push(`wizard “${name}” right ${box.right.toFixed(1)} is outside the column ${col.right.toFixed(1)}`);
        }
        const strip = bar.getBoundingClientRect();
        if (strip.width + 1 < innerWidth * 0.9) {
            problems.push(`wizard bar background is not full width (${strip.width.toFixed(0)} vs viewport ${innerWidth})`);
        }
        const inner = bar.querySelector(".linux-wizard-bar-inner") || bar;
        const innerBox = inner.getBoundingClientRect();
        const help = bar.querySelector(".wizard-btn-help");
        if (help && help.getClientRects().length) {
            const box = help.getBoundingClientRect();
            if (Math.abs(box.left - innerBox.left) > tol) {
                problems.push(`wizard Help left ${box.left.toFixed(1)} is not at the bar container left ${innerBox.left.toFixed(1)}`);
            }
        }
        const next = bar.querySelector(".wizard-btn-next");
        if (next && next.getClientRects().length) {
            const box = next.getBoundingClientRect();
            if (Math.abs(box.right - innerBox.right) > tol) {
                problems.push(`wizard Next right ${box.right.toFixed(1)} is not at the bar container right ${innerBox.right.toFixed(1)}`);
            }
            const cs = getComputedStyle(next);
            const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
            const labelEl = next.querySelector(".wizard-next-full") || next.querySelector(".wizard-btn-next-text") || next;
            const label = (labelEl.textContent || "").replace(/\s+/g, " ").trim();
            const textPlusPad = measureTextWidth(labelEl, label) + pad;
            if (box.width + tol < textPlusPad) {
                problems.push(`wizard Next width ${box.width.toFixed(1)} is narrower than its text plus padding ${textPlusPad.toFixed(1)}`);
            }
            const allowed = Math.max(cap, textPlusPad);
            if (box.width > allowed + tol) {
                problems.push(`wizard Next width ${box.width.toFixed(1)} is above the 24rem cap (${cap.toFixed(1)}) and wider than its text plus padding ${textPlusPad.toFixed(1)}`);
            }
            if (labelEl.getClientRects().length > 1) {
                problems.push(`wizard Next label wraps to ${labelEl.getClientRects().length} lines`);
            }
        }
        const prev = bar.querySelector(".wizard-btn-prev");
        if (prev && prev.getClientRects().length) {
            const labelEl = prev.querySelector(".wizard-btn-label") || prev;
            if (labelEl.getClientRects().length > 1) {
                problems.push(`wizard Previous label wraps to ${labelEl.getClientRects().length} lines`);
            }
        }
    }
    return problems;
}

export function inspectOverflow() {
    const se = document.scrollingElement || document.documentElement;
    const scrollW = Math.max(se.scrollWidth, document.documentElement.scrollWidth);
    if (scrollW > innerWidth + 2) return [`page horizontal scroll ${scrollW}>${innerWidth}`];
    return [];
}

export function inspectFoldAndCopy() {
    const problems = [];
    const figures = [...document.querySelectorAll("figure.linux-glass, figure")].filter((el) => {
        if (!el.querySelector("pre.linux-code, .code-fold")) return false;
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && getComputedStyle(el).display !== "none";
    });
    if (!figures.length) return { problems, figures: 0 };

    function bodyVisible(figure) {
        const body = figure.querySelector(".code-body");
        if (!body) return false;
        const cs = getComputedStyle(body);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const box = body.getBoundingClientRect();
        return box.height > 1 && cs.height !== "0px";
    }

    for (const figure of figures) {
        const title = figure.querySelector(".code-bar-title")?.textContent?.trim()?.slice(0, 50) || figure.querySelector("pre")?.id || "listing";
        const fold = figure.querySelector(".code-fold");
        const pre = figure.querySelector("pre.linux-code, pre");
        const raw = pre?.getAttribute("data-raw") || "";
        const deferred = Boolean(pre?.getAttribute("data-src")) && !raw;
        const lineCount = (raw || pre?.textContent || "").split("\n").length;
        const oneshot = /border-gold/.test(figure.className) || figure.hasAttribute("data-oneshot");
        const collapsed = figure.hasAttribute("data-collapsed");
        if (!deferred) {
            const shouldStartCollapsed = oneshot || lineCount > 24;
            if (shouldStartCollapsed && !collapsed) problems.push(`${title}: expected to start collapsed (${oneshot ? "oneshot" : `${lineCount} lines`})`);
            if (!shouldStartCollapsed && collapsed) problems.push(`${title}: expected to start expanded (${lineCount} lines)`);
        }
        if (collapsed && bodyVisible(figure)) problems.push(`${title}: collapsed listing still shows its body`);
        if (!collapsed && fold && !bodyVisible(figure)) problems.push(`${title}: expanded listing hides its body`);
        if (fold) {
            const expanded = fold.getAttribute("aria-expanded") === "true";
            if (expanded === collapsed) problems.push(`${title}: aria-expanded=${fold.getAttribute("aria-expanded")} disagrees with data-collapsed`);
        }
        const copy = figure.querySelector(".code-copy, [data-copy]");
        if (copy) {
            const idle = copy.querySelector(".code-copy-idle");
            const ok = copy.querySelector(".code-copy-ok");
            if (!idle || !ok) problems.push(`${title}: copy control is missing idle/ok icons`);
            else {
                const idleCs = getComputedStyle(idle);
                const okCs = getComputedStyle(ok);
                if (copy.getAttribute("data-state") !== "copied") {
                    if (Number(idleCs.opacity) < 0.9) problems.push(`${title}: clipboard icon is not the resting copy state`);
                    if (Number(okCs.opacity) > 0.1) problems.push(`${title}: check icon is visible before copy`);
                }
            }
        }
    }
    return { problems, figures: figures.length };
}
