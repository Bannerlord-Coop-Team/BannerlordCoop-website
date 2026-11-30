import { fontClassName } from "@/app/fonts";
import { resolveLocale } from "@/app/lib/localization/registry";
import { getLocale, getTranslations } from "@/app/lib/localization/server";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { linuxMetadata } from "./linux-metadata";

const SITE = "https://bannerlordcoop.com";

const SHELL_CLASSES = ["h-full", "antialiased", "min-h-full", "flex", "flex-col"];

type BuiltSheets = { site: string; guide: string; fonts: string; preload: string | null };

/** The built styles, read once. Hashes change only when the server is rebuilt. */
function readSheets(): BuiltSheets {
    const dir = join(process.cwd(), ".next/static/chunks");
    const sheets: BuiltSheets = { site: "", guide: "", fonts: "", preload: null };
    for (const file of readdirSync(dir)) {
        if (!file.endsWith(".css")) continue;
        const text = readFileSync(join(dir, file), "utf8").replaceAll("url(../media/", "url(/_next/static/media/");
        if (text.includes("@font-face")) {
            sheets.fonts = text;
            const latin = text.match(/font-family:Cormorant Garamond;font-style:normal;font-weight:600;[^}]*url\((\/_next\/static\/media\/[^)]+\.p\.[^)]+\.woff2)\)/);
            if (latin) sheets.preload = latin[1];
        } else if (text.includes(".site-container{") || text.includes(".site-container {")) sheets.site = text;
    }
    sheets.guide = readFileSync(join(process.cwd(), "src/app/(linux)/linux/linux-guide.css"), "utf8");
    return sheets;
}

let cachedSheets: BuiltSheets | null = null;
const purged = new Map<string, string>();

/** Keeps the site rules these pages use, then inlines them with the font and guide sheets. */
/** The webfont files are in the first stylesheet and block rendering until they load. */
/** Latin is the subset that starts with the basic range and lists U+0131. */
function isLatinFace(face: string): boolean {
    return /unicode-range:U\+[^,]*,U\+131,U\+152-153/.test(face);
}

/** Extra subsets a language actually draws. English needs none of them. */
function isLocaleFace(face: string, locale: string): boolean {
    if (["de", "es", "fr", "pt-BR", "pt-PT", "tr"].includes(locale) && face.includes("U+100-2BA")) return true;
    if (locale === "ru" && (face.includes("U+400-45F") || face.includes("U+100-2BA"))) return true;
    return false;
}

/** Heading, body, and label faces that are on screen at the first paint. */
function isCriticalFace(face: string): boolean {
    if (!isLatinFace(face)) return false;
    if (face.includes("font-family:Inter")) return true;
    if (face.includes("font-family:Cormorant Garamond") && /font-weight:(600|700)/.test(face)) return true;
    if (face.includes("font-family:Barlow Condensed") && /font-weight:(500|600|700)/.test(face)) return true;
    return false;
}

function splitFontFaces(css: string, locale: string): { initial: string; delayed: string; preloads: string[] } {
    const delayed: string[] = [];
    const preloads: string[] = [];
    const initial = css.replace(/@font-face\{[^}]+\}/g, (face) => {
        if (!face.includes("url(")) return "";
        const critical = isCriticalFace(face) || isLocaleFace(face, locale);
        if (!critical) {
            delayed.push(face);
            return "";
        }
        // Block, with the file preloaded, so the first paint is the webfont and nothing swaps after it.
        const shown = face.replaceAll("font-display:swap", "font-display:block");
        const url = shown.match(/url\((\/_next\/static\/media\/[^)]+\.woff2)\)/);
        if (url && !preloads.includes(url[1])) preloads.push(url[1]);
        return shown;
    });
    return { initial, delayed: delayed.join(""), preloads };
}

function inlineCss(markup: string, locale: string): { css: string; preloads: string[]; delayed: string } {
    if (!cachedSheets) cachedSheets = readSheets();
    const used = new Set(SHELL_CLASSES);
    for (const match of markup.matchAll(/class="([^"]*)"/g)) {
        for (const name of match[1].split(/\s+/)) if (name) used.add(name);
    }
    const key = [...used].sort().join(" ");
    let site = purged.get(key);
    if (!site) {
        site = purgeUtilities(cachedSheets.site, used);
        purged.set(key, site);
    }
    const { initial, delayed, preloads } = splitFontFaces(cachedSheets.fonts, locale);
    return { css: `${initial}${site}${cachedSheets.guide}`, preloads, delayed };
}

/** Drops Tailwind utilities whose classes are not in the rendered document. */
function purgeUtilities(css: string, used: Set<string>): string {
    const marker = "@layer utilities{";
    const start = css.indexOf(marker);
    if (start < 0) return css;
    const open = start + marker.length - 1;
    const close = matchingClose(css, open);
    const kept = filterBlock(css.slice(open + 1, close), used);
    return css.slice(0, start) + marker + kept + "}" + css.slice(close + 1);
}

function matchingClose(css: string, openBrace: number): number {
    let depth = 0;
    for (let index = openBrace; index < css.length; index += 1) {
        if (css[index] === "{") depth += 1;
        else if (css[index] === "}") {
            depth -= 1;
            if (depth === 0) return index;
        }
    }
    return css.length - 1;
}

function filterBlock(body: string, used: Set<string>): string {
    let out = "";
    let index = 0;
    while (index < body.length) {
        const open = body.indexOf("{", index);
        if (open < 0) break;
        const prelude = body.slice(index, open).trim();
        let depth = 1;
        let cursor = open + 1;
        while (cursor < body.length && depth) {
            if (body[cursor] === "{") depth += 1;
            else if (body[cursor] === "}") depth -= 1;
            cursor += 1;
        }
        const inner = body.slice(open + 1, cursor - 1);
        if (prelude.startsWith("@")) {
            const child = filterBlock(inner, used);
            if (child.trim()) out += `${prelude}{${child}}`;
        } else {
            const kept = splitCommas(prelude).filter((selector) => {
                const names = classesIn(selector);
                if (names.length === 0) return /:root|:host|(?:^|[\s>+~])(?:html|body|\*)\b/.test(selector);
                return names.every((name) => used.has(name));
            });
            if (kept.length) out += `${kept.join(",")}{${inner}}`;
        }
        index = cursor;
    }
    return out;
}

function splitCommas(selector: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index];
        if (char === "(" || char === "[") depth += 1;
        else if (char === ")" || char === "]") depth -= 1;
        else if (char === "," && depth === 0) {
            parts.push(selector.slice(start, index).trim());
            start = index + 1;
        }
    }
    parts.push(selector.slice(start).trim());
    return parts.filter(Boolean);
}

function classesIn(selector: string): string[] {
    const names: string[] = [];
    for (const match of selector.matchAll(/\.((?:\\.|[^\s,{>+~:[\]])+)/g)) {
        names.push(match[1].replace(/\\(.)/g, "$1"));
    }
    return names;
}

const FAMILIES: Record<string, string> = { ubuntu: "debian", debian: "debian", mint: "debian", fedora: "fedora", arch: "arch", manjaro: "arch", suse: "suse", bazzite: "immutable", deck: "deck", nix: "nix", other: "other" };

const BOOT = `(function(){var K="blc-distro-v1",F=${JSON.stringify(FAMILIES)};function known(id){return id&&F[id]?id:""}var mem="";function read(){var m=document.cookie.match(/(?:^|; )blc-distro-v1=([^;]*)/);var id=known(m?decodeURIComponent(m[1]):"");if(id)return id;try{id=localStorage.getItem(K)||""}catch(e){id=""}return known(id)||known(mem)}function write(id){mem=id;try{document.cookie=K+"="+encodeURIComponent(id)+"; Path=/; Max-Age=31536000; SameSite=Lax"}catch(e){}try{localStorage.setItem(K,id)}catch(e){}}var q=new URLSearchParams(location.search),pick=known(q.get("pick")||""),id=pick||read(),root=document.documentElement,page=root.getAttribute("data-distro-page")||"/linux/distro";if(!id)id=known(root.getAttribute("data-distro")||"");if(id){write(id);root.setAttribute("data-distro",id);root.setAttribute("data-family",F[id])}var resume=q.get("resume")||"";if(pick&&resume.charAt(0)==="/"&&resume.indexOf("//")<0&&resume.indexOf("\\\\")<0&&resume.indexOf("/linux")>=0){location.replace(resume);return}if(!id&&root.getAttribute("data-needs-distro")==="1")location.replace(page+"?resume="+encodeURIComponent(location.pathname+location.search+location.hash))})();`;

/** Black until the fonts, styles, backdrop picture and first-screen images are all ready. Then one fade. */
const REVEAL_STYLE = `<style>html:not(.linux-ready) body>:not(#linux-boot){visibility:hidden}html,body{background:#070806}#linux-boot{position:fixed;inset:0;z-index:100;background:#070806}#linux-boot.linux-boot-out{pointer-events:none;animation:linux-reveal 200ms cubic-bezier(0.2,0,0,1) forwards}@keyframes linux-reveal{from{opacity:1}to{opacity:0}}@media (prefers-reduced-motion:reduce){#linux-boot.linux-boot-out{animation:none;opacity:0}}</style>`;
const BACKDROP = "/images/linux/backdrop.webp";
const REVEAL = `(function(){var root=document.documentElement,BACKDROP=${JSON.stringify(BACKDROP)},SAFETY_MS=4000,revealed=false,safetyTimer=0;root.classList.add("linux-glass-wait");
function fitSubnav(){var bar=document.querySelector(".linux-subnav");if(bar)root.style.setProperty("--linux-subnav-h",bar.offsetHeight+"px")}
function clearCopyFromBar(){var bar=document.querySelector(".linux-wizard-bar");if(!bar)return;var nodes=document.querySelectorAll("[data-copy]"),btn=null;for(var i=0;i<nodes.length;i++){var r=nodes[i].getBoundingClientRect();if(r.width>0&&r.height>0){btn=nodes[i];break}}var fig=btn&&(btn.closest("figure")||btn.closest(".distro-panel"));if(!fig)return;fig.style.marginTop="";var br=bar.getBoundingClientRect(),bb=btn.getBoundingClientRect();if(bb.top>=br.bottom)return;if(br.top-bb.top>=24)return;if(bb.bottom<=br.top)return;var extra=Math.ceil(br.bottom-fig.getBoundingClientRect().top+8);if(extra>0)fig.style.marginTop=extra+"px"}function clearFoldFromBar(){var bar=document.querySelector(".linux-wizard-bar");if(!bar)return;var nodes=document.querySelectorAll(".linux-script-fold > summary");for(var i=0;i<nodes.length;i++){var s=nodes[i],r=s.getBoundingClientRect();if(!(r.width>0&&r.height>0))continue;var fig=s.closest("figure");if(!fig)return;var br=bar.getBoundingClientRect();if(r.top<br.top&&r.bottom>br.top&&r.top>0){var extra=Math.ceil(br.bottom-fig.getBoundingClientRect().top+8);var cur=parseFloat(fig.style.marginTop)||0;if(extra>cur)fig.style.marginTop=extra+"px"}return}}
function undeferTask(){return new Promise(function(resolve){requestAnimationFrame(function(){setTimeout(function(){undeferVisible();resolve()},0)})})}
function undeferOne(el){el.removeAttribute("data-defer");if(el.style)el.style.containIntrinsicBlockSize=""}
function undefer(){var list=document.querySelectorAll("[data-defer]");for(var i=0;i<list.length;i++)undeferOne(list[i]);scrollToHash()}
function undeferVisible(){var list=document.querySelectorAll("[data-defer]");for(var i=0;i<list.length;i++){var el=list[i],r=el.getBoundingClientRect();if(r.top<innerHeight+120)undeferOne(el)}scrollToHash()}
function scrollToHash(){if(location.hash.length<=1)return;var id=location.hash.slice(1);try{id=decodeURIComponent(id)}catch(e){}var target=document.getElementById(id);if(!target)return;var node=target;while(node){if(node.hasAttribute&&node.hasAttribute("data-defer"))undeferOne(node);node=node.parentElement}if(typeof fillAllCodeTails==="function")fillAllCodeTails();else target.querySelectorAll&&target.querySelectorAll(".linux-code-tail").forEach(function(el){var holder=el.querySelector(".linux-code-tail-src");if(holder){while(holder.firstChild)el.appendChild(holder.firstChild);holder.remove()}});target.scrollIntoView()}
function observeDeferred(){var list=document.querySelectorAll("[data-defer]");if(!list.length)return;if(!("IntersectionObserver" in window)){undefer();return}var io=new IntersectionObserver(function(entries){for(var i=0;i<entries.length;i++){if(entries[i].isIntersecting){undeferOne(entries[i].target);io.unobserve(entries[i].target)}}},{root:null,rootMargin:"240px 0px"});for(var j=0;j<list.length;j++)io.observe(list[j])}
function settled(promise){return new Promise(function(resolve){promise.then(function(){resolve(true)},function(){resolve(true)})})}
function pageLoaded(){return new Promise(function(resolve){if(document.readyState!=="loading")resolve();else addEventListener("DOMContentLoaded",function(){resolve()},{once:true})})}
function fontsLoaded(){var fonts=document.fonts;if(!fonts)return Promise.resolve();return new Promise(function(resolve){var done=false;function ok(){if(done)return;done=true;clearInterval(timer);resolve()}var timer=setInterval(function(){if(fonts.status==="loaded")ok()},40);fonts.ready.then(ok,ok)})}
function firstScreenImages(){var out=[],list=document.images;for(var i=0;i<list.length;i++){var img=list[i];if(img.loading==="lazy")continue;var r=img.getBoundingClientRect();if(r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0)out.push(img.complete&&img.naturalWidth?Promise.resolve():(img.decode?img.decode():new Promise(function(ok,no){img.addEventListener("load",ok,{once:true});img.addEventListener("error",no,{once:true})})))}return Promise.all(out.map(settled))}
function backdropDecoded(){if(!document.querySelector(".linux-backdrop-layer"))return Promise.resolve(true);return new Promise(function(resolve){var img=new Image();img.onerror=function(){resolve(false)};img.onload=function(){if(img.decode)img.decode().then(function(){resolve(true)},function(){resolve(true)});else resolve(true)};img.src=BACKDROP})}
function paintBehindCover(pictureReady){fitSubnav();clearCopyFromBar();clearFoldFromBar();var veil=document.querySelector(".linux-backdrop-veil");root.classList.remove("linux-glass-wait");if(veil)veil.classList.add("is-shown")}
function paintBackdrop(pictureReady){var layer=document.querySelector(".linux-backdrop-layer");if(layer&&pictureReady)layer.style.backgroundImage='url("'+BACKDROP+'")'}
function afterReveal(){observeDeferred();document.dispatchEvent(new Event("linux-guide-ready"))}
function reveal(pictureReady){if(revealed)return;revealed=true;if(safetyTimer)clearTimeout(safetyTimer);var boot=document.getElementById("linux-boot");paintBehindCover(pictureReady);if(!boot){paintBackdrop(pictureReady);root.classList.add("linux-ready");afterReveal();return}requestAnimationFrame(function(){requestAnimationFrame(function(){paintBackdrop(pictureReady);root.classList.add("linux-ready");afterReveal();boot.classList.add("linux-boot-out");var gone=false;function remove(){if(gone)return;gone=true;if(boot.parentNode)boot.remove()}boot.addEventListener("animationend",remove,{once:true});setTimeout(remove,260)})})}
function start(){Promise.all([Promise.all([pageLoaded(),fontsLoaded()]).then(undeferTask),firstScreenImages(),backdropDecoded()]).then(function(done){requestAnimationFrame(function(){reveal(done[2])})})}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();
addEventListener("resize",function(){fitSubnav();clearCopyFromBar();clearFoldFromBar()});
function bringIntoView(el){if(!el)return;var fig=el.closest&&el.closest("[data-defer]");if(fig)undeferOne(fig);void(el.offsetHeight);var root=document.documentElement;var prev=root.style.scrollBehavior;root.style.scrollBehavior="auto";var r=el.getBoundingClientRect();var se=document.scrollingElement||root;var pad=16;var y=(se.scrollTop||window.pageYOffset||0);if(r.top<pad)y+=r.top-pad;else if(r.bottom>innerHeight-pad)y+=r.bottom-(innerHeight-pad);se.scrollTop=y;window.scrollTo(0,y);root.style.scrollBehavior=prev}
document.addEventListener("beforetoggle",function(e){var t=e.target;if(!t||!t.id)return;var btn=document.querySelector('[aria-controls="'+t.id+'"]');if(btn)bringIntoView(btn)},true);
safetyTimer=setTimeout(function(){undefer();reveal(false);var layer=document.querySelector(".linux-backdrop-layer");if(layer&&!layer.style.backgroundImage){var img=new Image();img.onload=function(){layer.style.backgroundImage='url("'+BACKDROP+'")'};img.src=BACKDROP}},SAFETY_MS)})();`;
const SPECULATION = `<script type="speculationrules">${JSON.stringify({
    prerender: [{ where: { selector_matches: "a[rel~=prefetch]" }, eagerness: "moderate" }],
    prefetch: [{ where: { href_matches: "/*linux*" }, eagerness: "conservative" }],
})}</script>`;

/** A full document with no framework scripts. The guide pages that must paint first use this. */
export async function linuxDocument(path: string, title: string, description: string, body: ReactElement, options?: { locale?: string; distroId?: string | null; needsDistro?: boolean }) {
    const locale = resolveLocale(options?.locale ?? await getLocale());
    const metadata = await linuxMetadata(path, title, description, locale);
    const openGraph = metadata.openGraph;
    const image = `${SITE}/images/banner.png`;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const markup = renderToStaticMarkup(body);
    const { css, preloads } = inlineCss(markup, locale);
    const links = [
        `<link rel="canonical" href="${SITE}${path}"/>`,
        `<link rel="icon" href="/favicon.ico" sizes="any"/>`,
        ...(markup.includes("linux-backdrop-layer") ? [`<link rel="preload" as="image" type="image/webp" href="${BACKDROP}" fetchpriority="high"/>`] : []),
        ...preloads.map((href) => `<link rel="preload" as="font" type="font/woff2" href="${href}" crossorigin="anonymous" fetchpriority="high"/>`),
    ];
    // Faces are preloaded with font-display:block, so the first paint already uses them.
    const fontScript = "";
    const distroId = options?.distroId && FAMILIES[options.distroId] ? options.distroId : "";
    const htmlAttrs = [
        `lang="${escapeAttribute(locale)}"`,
        `class="${fontClassName}"`,
        `data-distro-page="${escapeAttribute(locale === "en" ? "/linux/distro" : `/${locale}/linux/distro`)}"`,
        options?.needsDistro ? `data-needs-distro="1"` : "",
        distroId ? `data-distro="${distroId}" data-family="${FAMILIES[distroId]}"` : "",
    ].filter(Boolean).join(" ");
    const metas = [
        `<meta name="viewport" content="width=device-width, initial-scale=1"/>`,
        `<meta name="description" content="${escapeAttribute(description)}"/>`,
        `<meta property="og:type" content="article"/>`,
        `<meta property="og:locale" content="${escapeAttribute(String(openGraph?.locale ?? "en_US"))}"/>`,
        `<meta property="og:site_name" content="Bannerlord Co-op"/>`,
        `<meta property="og:title" content="${escapeAttribute(title)}"/>`,
        `<meta property="og:description" content="${escapeAttribute(description)}"/>`,
        `<meta property="og:url" content="${SITE}${path}"/>`,
        `<meta property="og:image" content="${image}"/>`,
        `<meta name="twitter:card" content="summary_large_image"/>`,
        `<meta name="twitter:title" content="${escapeAttribute(title)}"/>`,
        `<meta name="twitter:description" content="${escapeAttribute(description)}"/>`,
        `<meta name="twitter:image" content="${image}"/>`,
    ];
    const html = `<!DOCTYPE html><html ${htmlAttrs}><head><meta charset="utf-8">${REVEAL_STYLE}<script>${REVEAL}</script><script>${BOOT}</script><title>${escapeText(title)}</title>${metas.join("")}${links.join("")}<style>${css}</style>${SPECULATION}<noscript><style>#linux-boot,.linux-backdrop-veil{display:none}[data-defer]{content-visibility:visible!important}body>*{visibility:visible!important}.linux-backdrop-layer{background-image:url(/images/linux/backdrop.webp)}</style></noscript></head><body class="min-h-full flex flex-col"><div id="linux-boot"></div>${markup}${fontScript}</body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

const PATH_LOCALES = new Set(["de", "es", "fr", "ja", "ko", "ru", "tr", "zh-CN", "pt-BR", "pt-PT"]);

/** Locale carried by a language path or its rewrite. Absent means the cookie locale. */
export function pageLocale(request: Request): string | undefined {
    const url = new URL(request.url);
    const query = url.searchParams.get("lang");
    if (query && PATH_LOCALES.has(query)) return query;
    const head = url.pathname.split("/").filter(Boolean)[0];
    if (head && PATH_LOCALES.has(head)) return head;
    const rewritten = request.headers.get("x-middleware-rewrite") ?? request.headers.get("next-url") ?? "";
    const fromHeader = new URL(rewritten || "http://localhost/", "http://localhost").searchParams.get("lang");
    return fromHeader && PATH_LOCALES.has(fromHeader) ? fromHeader : undefined;
}

/** Loads the guide copy for one of the measured routes. */
export async function guideCopy(titleKey: string, localeOverride?: string) {
    const locale = resolveLocale(localeOverride ?? await getLocale());
    const { t } = await getTranslations("linux", locale);
    return { title: t(titleKey), description: t("metadata.description") };
}

function escapeAttribute(value: string): string {
    return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function escapeText(value: string): string {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}
