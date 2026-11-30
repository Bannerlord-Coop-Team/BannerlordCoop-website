/* eslint-disable @next/next/no-html-link-for-pages -- anchors keep the client link runtime off these pages */
import { JsonLd, SITE_URL, organizationNode } from "@/app/lib/structured-data";
import { getLocale, getTranslations } from "@/app/lib/localization/server";
import { cookies, headers } from "next/headers";
import distroData from "./content/distros.json";
import { resolveLocale } from "@/app/lib/localization/registry";
import { checklistSections, ONESHOT_SECTION, routeLabels, routePath, sectionsById, showsDistroChip, wizardFlowFor, wizardNeighbors, wizardSteps, type Distro, type GuideRoute, type WizardFlow, type WizardStep } from "./guide-model";
import { choiceCard, goldButton, pageFrame, primaryButton, titleClass } from "./guide-styles";
import { LinuxFooter, LinuxHeader } from "./linux-chrome";
import { Icon } from "./icons";
import "./linux-guide.css";
import { faqSection, resetGuideIds, StaticGuideSection, StaticSection } from "./static-blocks";

/** English stays at /linux. Every other language is a real path a static host can serve. */
export function guideHref(locale: string, path: string): string {
    return locale === "en" ? path : `/${locale}${path}`;
}

function channel(value: number): number {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function contrast(foreground: [number, number, number], background: [number, number, number]): number {
    const light = (rgb: [number, number, number]) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    const a = light(foreground);
    const b = light(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function readableNameTint(color: string): string {
    const [r, g, b] = color.split(",").map((part) => Number(part.trim()));
    const background: [number, number, number] = [32, 30, 26];
    for (let step = 0; step <= 20; step += 1) {
        const mix = step / 20;
        const next: [number, number, number] = [
            Math.round(r + (255 - r) * mix),
            Math.round(g + (246 - g) * mix),
            Math.round(b + (228 - b) * mix),
        ];
        if (contrast(next, background) >= 4.5) return `rgb(${next[0]}, ${next[1]}, ${next[2]})`;
    }
    return "rgb(255, 246, 228)";
}
import { scopeSvg } from "./views/svg";
import { LangIconSprite } from "./lang-icons";

const distros = distroData as Distro[];

/** A stored id is used only when it is one of the guide's distros. */
function known(id: string | null): string | null {
    if (!id) return null;
    return distros.some((distro) => distro.id === id) ? id : null;
}

/** Server render of the three pages that must paint before the client runtime loads. */
export async function renderStaticLinux(view: "start" | "faq" | "distro" | "checklist" | "script" | "done" | "step", path: string, title: string, description: string, options?: { step?: WizardStep; resume?: string | null; locale?: string; flow?: WizardFlow }) {
    const locale = resolveLocale(options?.locale ?? await getLocale());
    const common = await getTranslations("common", locale);
    const linux = await getTranslations("linux", locale);
    const t = (key: string, params: Record<string, string | number> = {}) => linux.t(key, { date: "{date}", time: "{time}", ...params });
    const selectedId = known((await cookies()).get("blc-distro-v1")?.value ?? null);
    const selected = distros.find((distro) => distro.id === selectedId) ?? null;
    const step = options?.step;
    const flow: WizardFlow = step ? wizardFlowFor(step, options?.flow) : "manual";
    const route: GuideRoute = view === "faq" ? { view: "manual", section: "faq" }
        : view === "script" ? { view: "manual", section: ONESHOT_SECTION }
        : view === "checklist" ? { view: "manual" }
        : view === "done" ? { view: "done" }
        : view === "step" && step ? { view: "wizard", step }
        : view === "distro" ? { view: "distro" }
        : { view: "start" };
    const labels = routeLabels(route, t, flow);
    const activeSteps = route.view === "wizard" ? wizardSteps(flow) : [];
    const canDistro = showsDistroChip(route, selectedId ?? "pending");
    const herePath = guideHref(locale, path);
    resetGuideIds();
    return (
        <>
            {/* The original artwork, not a resized derivative. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <a className="linux-skip no-underline" href="#linux-guide">Skip to content</a>
            <div className="linux-backdrop-layer" aria-hidden="true"></div>
            <div className="linux-backdrop-veil" aria-hidden="true"></div>
            <JsonLd
                data={{
                    "@graph": [
                        organizationNode,
                        {
                            "@type": "TechArticle",
                            "@id": `${SITE_URL}${path}#guide`,
                            headline: title,
                            description,
                            inLanguage: locale,
                            url: `${SITE_URL}${path}`,
                            about: "Mount & Blade II: Bannerlord Co-op mod",
                            isPartOf: { "@id": `${SITE_URL}/#organization` },
                        },
                    ],
                }}
            />
            {await LinuxHeader({ t: common.t, locale, path, englishPreview: (await headers()).get("x-blc-preview") === "en" })}
            <main id="linux-guide" className="linux-guide relative isolate w-full min-w-0 flex-1 text-foreground" aria-label={t("ui.guideContent")}>
                <LangIconSprite />
                {view !== "start" && (
                    <nav className={`linux-subnav sticky top-0 z-30 border-b border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-[8px]${canDistro ? " can-distro has-distro" : ""}`} aria-label={t("ui.guide")}>
                        <div className={`${pageFrame} grid min-h-12 items-center gap-2 ${canDistro ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1"}`}>
                            <div className="subnav-crumb flex min-w-0 items-center gap-2 overflow-hidden">
                                <a href={guideHref(locale, "/linux")} rel="prefetch" className="inline-flex min-h-12 shrink-0 items-center gap-1 border-0 bg-transparent px-1 font-label text-base text-foreground no-underline hover:text-gold">
                                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                                    <span>{t("ui.menu")}</span>
                                </a>
                                <span className="subnav-sep" aria-hidden="true" />
                            </div>
                            {canDistro ? (
                                <div className="flex min-w-0 max-w-full items-center justify-self-end" role="group" aria-label={t("nav.dYour").replace(/[:：]\s*$/, "")}>
                                    {distros.map((distro) => (
                                        <a key={distro.id} rel="prefetch" className="distro-chip subnav-distro inline-flex min-h-12 items-center gap-2 border-l border-white/15 px-2 no-underline" data-for={distro.id} style={{ ["--d" as string]: distro.color, ["--ig" as string]: distro.glyph }} href={`${guideHref(locale, "/linux/distro")}?resume=${encodeURIComponent(herePath)}`} aria-label={`${t(distro.nameKey)} — change distro`}>
                                            <span className={`subnav-mark inline-grid h-6 w-6 place-items-center ${distro.art ? "is-art overflow-hidden" : ""}`} style={distro.art ? undefined : { backgroundColor: `rgb(${distro.color})` }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: scopeSvg(distro.svg, "subnav") }} />
                                            <strong className="subnav-distro-name max-w-44 truncate font-label text-base font-semibold" style={{ color: readableNameTint(distro.color) }}>{t(distro.nameKey)}</strong>
                                        </a>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                        {route.view === "wizard" && (
                            <div className="h-1 bg-transparent" role="progressbar" aria-label={labels.progress} aria-valuemin={1} aria-valuemax={activeSteps.length} aria-valuenow={activeSteps.indexOf(route.step) + 1} aria-valuetext={labels.progress}>
                                <span className="block h-full bg-gold" style={{ width: `${((activeSteps.indexOf(route.step) + 1) / activeSteps.length) * 100}%` }} />
                            </div>
                        )}
                    </nav>
                )}
                {view === "start" && <StaticStart t={t} locale={locale} />}
                {view === "distro" && <StaticDistro t={t} locale={locale} selectedId={selectedId} resume={options?.resume ?? null} />}
                {view === "checklist" && <StaticChecklist t={t} locale={locale} distro={selected} />}
                {view === "script" && sectionsById.get(ONESHOT_SECTION) && (
                    <section aria-labelledby="manual-title">
                        <div className={`${pageFrame} py-12 sm:py-16`}>
                            <StaticGuideSection section={sectionsById.get(ONESHOT_SECTION)!} t={t} distro={selected} alone annotate={locale === "en"} />
                        </div>
                    </section>
                )}
                {view === "step" && step && <StaticStep t={t} locale={locale} step={step} distro={selected} />}
                {view === "done" && <StaticDone t={t} locale={locale} />}
                {view === "faq" && (
                    <section aria-labelledby="manual-title">
                        <div className={`${pageFrame} py-12 sm:py-16`}>
                            <StaticSection section={faqSection()} t={t} annotate={locale === "en"} />
                        </div>
                    </section>
                )}
            </main>
            {view === "step" && step && <StaticStepBar t={t} locale={locale} step={step} nextLabel={labels.nextLabel} flow={flow} label={labels.progress} />}
            <LinuxFooter t={common} locale={locale} year={common.number(new Date().getUTCFullYear(), { useGrouping: false })} />
            <script
                dangerouslySetInnerHTML={{
                    __html: `function parkCodeTails(){document.querySelectorAll(".linux-code-tail").forEach(function(el){if(el.getAttribute("data-parked")==="1")return;var holder=document.createElement("span");holder.className="linux-code-tail-src";holder.hidden=true;holder.style.display="none";while(el.firstChild)holder.appendChild(el.firstChild);el.appendChild(holder);el.setAttribute("data-parked","1")})}
function fillCodeTail(el){if(document.querySelector("[popover]:popover-open"))return false;var figure=el.closest("figure");if(figure&&figure.hasAttribute("data-collapsed"))return false;var holder=el.querySelector(".linux-code-tail-src");if(!holder)return true;while(holder.firstChild)el.appendChild(holder.firstChild);holder.remove();el.setAttribute("data-filled","1");return true}
function fillAllCodeTails(){document.querySelectorAll(".linux-code-tail").forEach(fillCodeTail)}
function watchCodeTails(){var tails=document.querySelectorAll(".linux-code-tail[data-parked]:not([data-filled])");if(!tails.length)return;if(!("IntersectionObserver" in window)){fillAllCodeTails();return}var io=new IntersectionObserver(function(entries){for(var i=0;i<entries.length;i++){if(entries[i].isIntersecting){if(fillCodeTail(entries[i].target))io.unobserve(entries[i].target)}}},{root:null,rootMargin:"320px 0px"});document.addEventListener("toggle",function(){if(document.querySelector("[popover]:popover-open"))return;document.querySelectorAll(".linux-code-tail[data-parked]:not([data-filled])").forEach(function(el){var r=el.getBoundingClientRect();if(r.bottom> -320&&r.top<innerHeight+320&&fillCodeTail(el))try{io.unobserve(el)}catch(e){}})},true);for(var j=0;j<tails.length;j++)io.observe(tails[j])}
var tailsArmed=false;function armCodeTails(){if(tailsArmed)return;tailsArmed=true;watchCodeTails()}
parkCodeTails();
addEventListener("scroll",function(){setTimeout(armCodeTails,400)},{once:true,passive:true,capture:true});
addEventListener("pointerdown",armCodeTails,{once:true});
addEventListener("keydown",armCodeTails,{once:true});
function setCodeFold(figure,open){var btn=figure.querySelector(".code-fold");if(open){figure.removeAttribute("data-collapsed");var body=figure.querySelector(".code-body");if(body&&body.hasAttribute("data-defer")){body.removeAttribute("data-defer");if(body.style)body.style.containIntrinsicBlockSize=""}figure.querySelectorAll(".linux-code-tail").forEach(function(el){fillCodeTail(el)})}else figure.setAttribute("data-collapsed","");if(btn){btn.setAttribute("aria-expanded",open?"true":"false");var label=open?btn.getAttribute("data-collapse"):btn.getAttribute("data-expand");if(label)btn.setAttribute("aria-label",label)}}
document.addEventListener("click",function(e){var b=e.target&&e.target.closest?e.target.closest(".code-fold"):null;if(!b)return;var figure=b.closest("figure");if(figure)setCodeFold(figure,figure.hasAttribute("data-collapsed"))});
function expandAllCode(){document.querySelectorAll("figure[data-collapsed]").forEach(function(fig){fig.setAttribute("data-was-collapsed","1");setCodeFold(fig,true)});fillAllCodeTails()}
function restoreCodeFolds(){document.querySelectorAll("figure[data-was-collapsed]").forEach(function(fig){fig.removeAttribute("data-was-collapsed");setCodeFold(fig,false)})}
addEventListener("beforeprint",expandAllCode);
addEventListener("afterprint",restoreCodeFolds);
document.addEventListener("linux-guide-ready",function(){setTimeout(armCodeTails,2500)},{once:true});
function fillDistroScripts(){var id=document.documentElement.getAttribute("data-distro")||"";var family=document.documentElement.getAttribute("data-family")||"";document.querySelectorAll("pre[data-src]").forEach(function(pre){var panel=pre.closest(".distro-panel");if(panel){var token=panel.getAttribute("data-for")||"";var ok=token.split(/\\s+/).indexOf("script-"+id)>=0||(family&&token.split(/\\s+/).indexOf("family-"+family)>=0);if(!ok)return}if(pre.getAttribute("data-filled")==="1")return;fetch(pre.getAttribute("data-src")).then(function(response){return response.text()}).then(function(text){pre.setAttribute("data-raw",text);var code=pre.querySelector("code");if(code)code.textContent=text;pre.setAttribute("data-filled","1")})})}fillDistroScripts();new MutationObserver(fillDistroScripts).observe(document.documentElement,{attributes:true,attributeFilter:["data-distro","data-family"]});document.addEventListener("submit",function(e){var form=e.target;if(!form||!form.classList||!form.classList.contains("distro-choice"))return;var pick=form.querySelector("input[name=pick]");if(!pick)return;e.preventDefault();var id=pick.value;try{document.cookie="blc-distro-v1="+encodeURIComponent(id)+"; Path=/; Max-Age=31536000; SameSite=Lax"}catch(err){}try{localStorage.setItem("blc-distro-v1",id)}catch(err){}var resume=form.querySelector("input[name=resume]");var next=resume&&resume.value&&resume.value.charAt(0)==="/"?resume.value:location.pathname;location.assign(next)},true);var picked=document.documentElement.getAttribute("data-distro");if(picked){document.querySelectorAll("[data-pick]").forEach(function(form){var button=form.querySelector("button");if(button)button.setAttribute("aria-pressed",form.getAttribute("data-pick")===picked?"true":"false")})}var resumeNow=new URLSearchParams(location.search).get("resume")||"";if(resumeNow.charAt(0)==="/"&&resumeNow.indexOf("//")<0){document.querySelectorAll("form.distro-choice").forEach(function(form){if(form.querySelector("input[name=resume]"))return;var input=document.createElement("input");input.type="hidden";input.name="resume";input.value=resumeNow;form.appendChild(input)})}document.addEventListener("click",function(e){var b=e.target&&e.target.closest?e.target.closest("[data-copy]"):null;if(!b)return;var pre=document.getElementById(b.getAttribute("data-copy"));var text=pre?(pre.getAttribute("data-raw")||pre.textContent||""):"";var ok=b.getAttribute("data-copied");var fail=b.getAttribute("data-failed");var live=b.querySelector(".code-copy-live");function done(label,reset,kind){b.setAttribute("data-state",kind);if(label)b.setAttribute("aria-label",label);if(live)live.textContent=kind==="copied"?label:"";clearTimeout(b._t);b._t=setTimeout(function(){b.removeAttribute("data-state");b.setAttribute("aria-label",b.getAttribute("data-label")||"");if(live)live.textContent=""},reset)}if(!text||!navigator.clipboard){done(fail,Number(b.getAttribute("data-reset-fail"))||4000,"failed");return}navigator.clipboard.writeText(text).then(function(){done(ok,Number(b.getAttribute("data-reset-ok"))||1500,"copied")},function(){done(fail,Number(b.getAttribute("data-reset-fail"))||4000,"failed")})});function termButton(node){return node&&node.closest?node.closest("[data-term]"):null}function termPop(button){return document.getElementById(button.getAttribute("aria-controls")||"")}function placeTerm(button){var pop=termPop(button);if(!pop)return;var margin=12;var offset=8;pop.style.position="fixed";pop.style.inset="auto";pop.style.right="auto";pop.style.bottom="auto";pop.style.margin="0";pop.style.boxSizing="border-box";pop.style.height="auto";pop.style.maxHeight="none";pop.style.overflow="hidden";pop.style.whiteSpace="normal";pop.style.overflowWrap="anywhere";pop.style.wordBreak="normal";pop.style.textAlign="start";pop.style.textTransform="none";pop.style.letterSpacing="normal";pop.style.lineHeight="1.5";pop.style.maxWidth="min(22rem, calc(100vw - 24px))";pop.style.width="max-content";pop.style.left="0px";pop.style.top="0px";var width=pop.offsetWidth;var height=pop.offsetHeight;var roomX=window.innerWidth-margin*2;if(width>roomX){pop.style.width=roomX+"px";width=pop.offsetWidth;height=pop.offsetHeight}var rect=button.getBoundingClientRect();var left=Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth-width-margin));var below=rect.bottom+offset;var above=rect.top-height-offset;var top=below;if(below+height>window.innerHeight-margin){if(above>=margin)top=above;else{var roomBelow=window.innerHeight-margin-below;var roomAbove=rect.top-margin*2;top=roomAbove>roomBelow?Math.max(margin,above):below;if(top+height>window.innerHeight-margin)top=Math.max(margin,window.innerHeight-margin-height);if(top<margin)top=margin}}if(height>window.innerHeight-margin*2){var maxH=Math.max(48, window.innerHeight-margin*2);pop.style.maxHeight=maxH+"px";pop.style.overflowY="auto";height=pop.offsetHeight;if(top+height>window.innerHeight-margin)top=Math.max(margin,window.innerHeight-margin-height);if(top<margin)top=margin}pop.style.left=left+"px";pop.style.top=top+"px"}function openTerm(button){var pop=termPop(button);if(pop&&pop.showPopover&&!pop.matches(":popover-open"))pop.showPopover();button.setAttribute("aria-expanded","true");placeTerm(button)}var termHover=false;document.addEventListener("pointerover",function(e){if(e.pointerType&&e.pointerType!=="mouse")return;var b=termButton(e.target);if(!b)return;openTerm(b);termHover=true});document.addEventListener("focusin",function(e){var b=termButton(e.target);if(b)openTerm(b)});document.addEventListener("click",function(e){var b=termButton(e.target);if(!b)return;var pop=termPop(b);if(pop&&pop.matches(":popover-open")){e.preventDefault();termHover=false}},true);function onTermToggle(e){var pop=e.target;if(!pop||!pop.matches||!pop.matches("[popover]")||!pop.id)return;var open=e.newState==="open"||(!e.newState&&pop.matches(":popover-open"));var btn=document.querySelector('[aria-controls="'+pop.id+'"]');if(btn){btn.setAttribute("aria-expanded",open?"true":"false");if(open){if(e.type==="beforetoggle")queueMicrotask(function(){placeTerm(btn)});else placeTerm(btn)}}}document.addEventListener("beforetoggle",onTermToggle,true);document.addEventListener("toggle",onTermToggle,true);addEventListener("scroll",function(){var open=document.querySelector("[popover]:popover-open");if(!open||!open.id)return;var btn=document.querySelector('[aria-controls="'+open.id+'"]');if(btn)placeTerm(btn)},true);addEventListener("resize",function(){var open=document.querySelector("[popover]:popover-open");if(!open||!open.id)return;var btn=document.querySelector('[aria-controls="'+open.id+'"]');if(btn)placeTerm(btn)});document.addEventListener("keydown",function(e){if(e.key!=="Escape")return;var open=document.querySelector("[popover]:popover-open");if(!open||!open.id)return;var id=open.id;if(open.hidePopover)open.hidePopover();var btn=document.querySelector('[aria-controls="'+id+'"]');if(btn&&btn.focus)btn.focus()});function openLinkedStage(){var raw=(location.hash||"").slice(1);if(!raw)return;var el=document.getElementById(decodeURIComponent(raw));if(!el)return;var node=el;while(node){if(node.tagName==="DETAILS")node.open=true;node=node.parentElement}document.documentElement.style.scrollBehavior="auto";requestAnimationFrame(function(){el.scrollIntoView()})}openLinkedStage();addEventListener("hashchange",openLinkedStage);var fold=document.querySelector(".linux-fold");if(fold){function stageList(){return [].slice.call(document.querySelectorAll("details.linux-stage"))}function syncFold(){var anyClosed=stageList().some(function(stage){return !stage.open});fold.textContent=anyClosed?fold.getAttribute("data-expand"):fold.getAttribute("data-collapse")}fold.addEventListener("click",function(){fold.setAttribute("aria-pressed","true");var stages=stageList();var open=stages.some(function(stage){return !stage.open});setTimeout(function(){stages.forEach(function(stage){stage.open=open});syncFold()},0)});document.addEventListener("toggle",function(e){if(e.target&&e.target.classList&&e.target.classList.contains("linux-stage"))syncFold()});syncFold()}`,
                }}
            />
        </>
    );
}

/** Opening choices. Each one is a real address, so a missing distro is handled by that page. */
function StaticStart({ t, locale }: { t: (key: string) => string; locale: string }) {
    return (
        <section className="guide-stage" aria-labelledby="start-title">
            <div className={pageFrame}>
                <h1 id="start-title" tabIndex={-1} className={titleClass}>{t("ui.startTitle")}</h1>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.startSub")}</p>
                <div className="guide-choices guide-choices-4 mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <a rel="prefetch" className={`${choiceCard} choice-recommended border-gold/60 no-underline`} href={`${guideHref(locale, "/linux/step/terminal")}?flow=script`}>
                        <span className="font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold">{t("ui.recommended")}</span>
                        <strong className="mt-1 block font-display text-2xl font-semibold">{t("ui.oneScript")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.recommendedSub")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref(locale, "/linux/step/overview")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.stepByStep")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.walk")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref(locale, "/linux/checklist")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.fullChecklist")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.checklistSub")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref(locale, "/linux/faq")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.faq")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.faqSub")}</span>
                    </a>
                </div>
            </div>
        </section>
    );
}

/** Distro cards. The choice is stored before the browser leaves this page. */
function StaticDistro({ t, locale, selectedId, resume }: { t: (key: string) => string; locale: string; selectedId: string | null; resume: string | null }) {
    return (
        <section className="guide-stage" aria-labelledby="distro-title">
            <div className={pageFrame}>
                <h1 id="distro-title" tabIndex={-1} className={titleClass}>{t("nav.dTitle")}</h1>
                {resume && locale === "en" ? <p className="mt-4 max-w-xl text-foreground">Choosing one brings you back to the step you left.</p> : null}
                <div className="guide-choices guide-choices-2 mt-6 grid gap-3 sm:grid-cols-2" role="group" aria-label={t("nav.dGroup")}>
                    {distros.map((distro) => {
                        const selected = distro.id === selectedId;
                        return (
                            <form key={distro.id} method="get" action={guideHref(locale, "/linux/distro")} className="distro-choice block min-w-0" data-pick={distro.id}>
                                <input type="hidden" name="pick" value={distro.id} />
                                {resume && <input type="hidden" name="resume" value={resume} />}
                                <button
                                    type="submit"
                                    className={`${choiceCard} grid min-h-[7.5rem] grid-cols-[48px_minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-3 ${selected ? "border-gold" : ""}`}
                                    style={{ ["--d" as string]: distro.color, ["--ig" as string]: distro.glyph }}
                                    aria-pressed={selected}
                                >
                                    <svg className="distro-picked absolute top-3 right-3 text-gold" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                                        <path d="m5 13 4 4L19 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                    <span className={`distro-mark col-start-1 row-span-2 inline-grid h-12 w-12 place-items-center rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] ${distro.art ? "is-art overflow-hidden bg-[#111]" : "bg-[rgb(var(--d))]"}`} dangerouslySetInnerHTML={{ __html: scopeSvg(distro.svg, distro.id) }} />
                                    <strong className="col-start-2 font-display text-2xl font-semibold">{t(distro.nameKey)}</strong>
                                    <span className="distro-blurb col-start-2 text-foreground">{t(distro.blurbKey)}</span>
                                </button>
                            </form>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}

function StaticChecklist({ t, locale, distro }: { t: (key: string) => string; locale: string; distro: Distro | null }) {
    return (
        <section aria-labelledby="manual-title">
            <div className={`${pageFrame} py-12 sm:py-16`}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <h1 id="manual-title" tabIndex={-1} className={titleClass}>{t("ui.fullChecklist")}</h1>
                    {locale === "en" ? <button type="button" className="linux-fold inline-flex min-h-12 items-center border-0 bg-transparent px-1 font-label text-sm font-semibold uppercase tracking-[0.12em] text-gold" data-expand="Expand all" data-collapse="Collapse all">Expand all</button> : null}
                </div>
                <div className="linux-stages mt-4">
                    {checklistSections.map((section, index) => <StaticGuideSection key={section.id} section={section} t={t} distro={distro} annotate={locale === "en"} stageIndex={index} />)}
                </div>
            </div>
        </section>
    );
}

function stepHref(locale: string, step: WizardStep, flow: WizardFlow) {
    const href = guideHref(locale, `/linux/step/${step}`);
    return flow === "script" ? `${href}?flow=script` : href;
}

function StaticStep({ t, locale, step, distro }: { t: (key: string) => string; locale: string; step: WizardStep; distro: Distro | null }) {
    const section = sectionsById.get(step);
    if (!section) return null;
    return (
        <section aria-labelledby="wizard-title">
            <div className={`${pageFrame} wizard-copy py-12 sm:py-16`}>
                <StaticGuideSection section={section} t={t} distro={distro} wizard alone annotate={locale === "en"} />
            </div>
        </section>
    );
}

/** Previous, Help, and Next. A body child after the guide, so it sticks to the bottom of the
    screen while reading and stops above the footer at the end of the page. */
function StaticStepBar({ t, locale, step, nextLabel, flow, label }: { t: (key: string) => string; locale: string; step: WizardStep; nextLabel: string; flow: WizardFlow; label: string }) {
    const neighbors = wizardNeighbors(step, flow);
    const nextDestination = neighbors.next.view === "wizard" ? t(sectionsById.get(neighbors.next.step)?.titleKey ?? "ui.finish") : t("ui.finish");
    return (
        <nav className="linux-wizard-bar z-20 flex flex-nowrap items-stretch justify-center px-3 py-3" aria-label={label}>
            <div className="linux-wizard-bar-inner">
            {neighbors.previous && (
                <a rel="prefetch" className={`${goldButton} wizard-btn wizard-btn-prev no-underline`} href={neighbors.previous.view === "wizard" ? stepHref(locale, neighbors.previous.step, flow) : guideHref(locale, routePath(neighbors.previous))} aria-label={t("ui.previous")} title={t("ui.previous")}>
                    <Icon name="chevron" className="wizard-btn-icon wizard-btn-icon-prev" />
                    <span className="wizard-btn-label">{t("ui.previous")}</span>
                </a>
            )}
            <a rel="prefetch" className={`${goldButton} wizard-btn wizard-btn-help no-underline`} href={`${guideHref(locale, "/linux/checklist")}#sec-troubleshooting`} aria-label={t("ui.help")} title={t("ui.help")}>
                <Icon name="help" className="wizard-btn-icon" />
                <span className="wizard-btn-label">{t("ui.help")}</span>
            </a>
            <a rel="prefetch" className={`${primaryButton} wizard-btn wizard-btn-next no-underline`} href={neighbors.next.view === "wizard" ? stepHref(locale, neighbors.next.step, flow) : guideHref(locale, routePath(neighbors.next))} aria-label={nextLabel} title={nextLabel}>
                <span className="wizard-btn-next-text">
                    <span className="wizard-next-full">{nextLabel}</span>
                    <span className="wizard-next-short">{nextDestination}</span>
                </span>
            </a>
            </div>
        </nav>
    );
}

function StaticDone({ t, locale }: { t: (key: string) => string; locale: string }) {
    return (
        <section className="guide-stage" aria-labelledby="done-title">
            <div className={pageFrame}>
                <h1 id="done-title" tabIndex={-1} className={titleClass}>{t("ui.doneTitle")}</h1>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.doneBody")}</p>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.doneRecap")}</p>
                <div className="mt-6 flex flex-wrap gap-3">
                    <a rel="prefetch" className={`${goldButton} no-underline`} href={`${guideHref(locale, "/linux/checklist")}#sec-troubleshooting`}>{t("section.troubleshooting.title")}</a>
                    <a rel="prefetch" className={`${primaryButton} no-underline`} href={guideHref(locale, "/linux/faq")}>{t("section.faq.title")}</a>
                </div>
            </div>
        </section>
    );
}
