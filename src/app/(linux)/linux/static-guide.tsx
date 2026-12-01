import { JsonLd, SITE_URL, organizationNode } from "@/app/lib/structured-data";
import { getTranslations } from "@/app/lib/localization/server";
import { resolveLocale } from "@/app/lib/localization/registry";
import distroData from "./content/distros.json";
import { checklistSections, guideHref, ONESHOT_SECTION, routeLabels, routePath, sectionsById, showsDistroChip, wizardFlowFor, wizardNeighbors, wizardSteps, type Distro, type GuideRoute, type WizardFlow, type WizardStep } from "./guide-model";
import { choiceCard, goldButton, pageFrame, primaryButton, titleClass } from "./guide-styles";
import { Icon } from "./icons";
import "./linux-guide.css";
import { faqSection, StaticGuideSection, StaticSection } from "./static-blocks";
import { scopeSvg } from "./views/svg";
import { LangIconSprite } from "./lang-icons";
import { readableNameTint } from "./distro-tint";
import { GuideInteractions } from "./guide-interactions";
import { DISTRO_FAMILIES } from "./distro-choice";

const distros = distroData as Distro[];

/** Server render of one guide route. Locale, distro and title are passed in by the page shell. */
export async function renderStaticLinux(options: {
    route: GuideRoute;
    locale: string;
    distroId: string | null;
    title: string;
    description: string;
    resume?: string | null;
    flow?: WizardFlow;
    family?: string | null;
}) {
    const { title, description } = options;
    const locale = resolveLocale(options.locale);
    const linux = await getTranslations("linux", locale);
    const t = (key: string, params: Record<string, string | number> = {}) => linux.t(key, { date: "{date}", time: "{time}", ...params });
    const selectedId = options.distroId;
    const selected = distros.find((distro) => distro.id === selectedId) ?? null;
    const route = options.route;
    const step = route.view === "wizard" ? route.step : undefined;
    const flow: WizardFlow = step ? wizardFlowFor(step, options.flow) : "manual";
    const path = routePath(route);
    const labels = routeLabels(route, t, flow);
    const activeSteps = route.view === "wizard" ? wizardSteps(flow) : [];
    const canDistro = showsDistroChip(route, selectedId ?? "pending");
    const herePath = guideHref(path);
    const englishNotes = locale === "en";
    const compactLayout = locale === "en";
    const view = route.view === "manual" && route.section === "faq" ? "faq"
        : route.view === "manual" && route.section === ONESHOT_SECTION ? "script"
        : route.view === "manual" ? "checklist"
        : route.view;
    return (
        <>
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
            <main id="linux-guide" className="linux-guide relative isolate w-full min-w-0 flex-1 text-foreground" aria-label={t("ui.guideContent")}>
                <LangIconSprite />
                {view !== "start" && (
                    <nav className={`linux-subnav sticky top-0 z-30 border-b border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-[8px]${canDistro ? " can-distro has-distro" : ""}`} aria-label={t("ui.guide")}>
                        <div className={`${pageFrame} grid min-h-12 items-center gap-2 ${canDistro ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1"}`}>
                            <div className="subnav-crumb flex min-w-0 items-center gap-2 overflow-hidden">
                                <a href={guideHref("/linux")} rel="prefetch" className="inline-flex min-h-12 shrink-0 items-center gap-1 border-0 bg-transparent px-1 font-label text-base text-foreground no-underline hover:text-gold">
                                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                                    <span>{t("ui.menu")}</span>
                                </a>
                                <span className="subnav-sep" aria-hidden="true" />
                            </div>
                            {canDistro ? (
                                <div className="flex min-w-0 max-w-full items-center justify-self-end" role="group" aria-label={t("nav.dYour").replace(/[:：]\s*$/, "")}>
                                    {distros.map((distro) => (
                                        <a key={distro.id} rel="prefetch" className="distro-chip subnav-distro inline-flex min-h-12 items-center gap-2 border-l border-white/15 px-2 no-underline" data-for={distro.id} style={{ ["--d" as string]: distro.color, ["--ig" as string]: distro.glyph }} href={`${guideHref("/linux/distro")}?resume=${encodeURIComponent(herePath)}`} aria-label={`${t(distro.nameKey)} — change distro`}>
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
                {view === "start" && <StaticStart t={t} />}
                {view === "distro" && <StaticDistro t={t} selectedId={selectedId} resume={options?.resume ?? null} />}
                {view === "checklist" && <StaticChecklist t={t} distro={selected} englishNotes={englishNotes} compactLayout={compactLayout} />}
                {view === "script" && sectionsById.get(ONESHOT_SECTION) && (
                    <section aria-labelledby="manual-title">
                        <div className={`${pageFrame} py-12 sm:py-16`}>
                            <StaticGuideSection section={sectionsById.get(ONESHOT_SECTION)!} t={t} distro={selected} alone englishNotes={englishNotes} compactLayout={compactLayout} />
                        </div>
                    </section>
                )}
                {view === "wizard" && step && <StaticStep t={t} step={step} distro={selected} englishNotes={englishNotes} compactLayout={compactLayout} />}
                {view === "done" && <StaticDone t={t} />}
                {view === "faq" && (
                    <section aria-labelledby="manual-title">
                        <div className={`${pageFrame} py-12 sm:py-16`}>
                            <StaticSection section={faqSection()} t={t} englishNotes={englishNotes} compactLayout={compactLayout} />
                        </div>
                    </section>
                )}
            </main>
            {view === "wizard" && step && <StaticStepBar t={t} step={step} nextLabel={labels.nextLabel} flow={flow} label={labels.progress} />}
            <GuideInteractions distroId={selectedId} family={options.family ?? (selectedId ? DISTRO_FAMILIES[selectedId] ?? null : null)} />
        </>
    );
}

/** Opening choices. Each one is a real address, so a missing distro is handled by that page. */
function StaticStart({ t }: { t: (key: string) => string }) {
    return (
        <section className="guide-stage" aria-labelledby="start-title">
            <div className={pageFrame}>
                <h1 id="start-title" tabIndex={-1} className={titleClass}>{t("ui.startTitle")}</h1>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.startSub")}</p>
                <div className="guide-choices guide-choices-4 mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <a rel="prefetch" className={`${choiceCard} choice-recommended border-gold/60 no-underline`} href={`${guideHref("/linux/step/terminal")}?flow=script`}>
                        <span className="font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold">{t("ui.recommended")}</span>
                        <strong className="mt-1 block font-display text-2xl font-semibold">{t("ui.oneScript")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.recommendedSub")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref("/linux/step/overview")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.stepByStep")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.walk")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref("/linux/checklist")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.fullChecklist")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.checklistSub")}</span>
                    </a>
                    <a rel="prefetch" className={`${choiceCard} no-underline`} href={guideHref("/linux/faq")}>
                        <strong className="block font-display text-2xl font-semibold">{t("ui.faq")}</strong>
                        <span className="mt-2 text-foreground">{t("ui.faqSub")}</span>
                    </a>
                </div>
            </div>
        </section>
    );
}

/** Distro cards. The choice is stored before the browser leaves this page. */
function StaticDistro({ t, selectedId, resume }: { t: (key: string) => string; selectedId: string | null; resume: string | null }) {
    return (
        <section className="guide-stage" aria-labelledby="distro-title">
            <div className={pageFrame}>
                <h1 id="distro-title" tabIndex={-1} className={titleClass}>{t("nav.dTitle")}</h1>
                {resume ? <p className="mt-4 max-w-xl text-foreground">{t("notes.resumeStep")}</p> : null}
                <div className="guide-choices guide-choices-2 mt-6 grid gap-3 sm:grid-cols-2" role="group" aria-label={t("nav.dGroup")}>
                    {distros.map((distro) => {
                        const selected = distro.id === selectedId;
                        return (
                            <form key={distro.id} method="post" action="/linux/distro/choose" className="distro-choice block min-w-0" data-pick={distro.id}>
                                <input type="hidden" name="id" value={distro.id} />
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

function StaticChecklist({ t, distro, englishNotes, compactLayout }: { t: (key: string) => string; distro: Distro | null; englishNotes: boolean; compactLayout: boolean }) {
    return (
        <section aria-labelledby="manual-title">
            <div className={`${pageFrame} py-12 sm:py-16`}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <h1 id="manual-title" tabIndex={-1} className={titleClass}>{t("ui.fullChecklist")}</h1>
                    <button type="button" className="linux-fold inline-flex min-h-12 items-center border-0 bg-transparent px-1 font-label text-sm font-semibold uppercase tracking-[0.12em] text-gold" data-expand={t("notes.expandAll")} data-collapse={t("notes.collapseAll")}>{t("notes.expandAll")}</button>
                </div>
                <div className="linux-stages mt-4">
                    {checklistSections.map((section, index) => <StaticGuideSection key={section.id} section={section} t={t} distro={distro} englishNotes={englishNotes} compactLayout={compactLayout} stageIndex={index} />)}
                </div>
            </div>
        </section>
    );
}

function stepHref(step: WizardStep, flow: WizardFlow) {
    const href = guideHref(`/linux/step/${step}`);
    return flow === "script" ? `${href}?flow=script` : href;
}

function StaticStep({ t, step, distro, englishNotes, compactLayout }: { t: (key: string) => string; step: WizardStep; distro: Distro | null; englishNotes: boolean; compactLayout: boolean }) {
    const section = sectionsById.get(step);
    if (!section) return null;
    return (
        <section aria-labelledby="wizard-title">
            <div className={`${pageFrame} wizard-copy py-12 sm:py-16`}>
                <StaticGuideSection section={section} t={t} distro={distro} wizard alone englishNotes={englishNotes} compactLayout={compactLayout} />
            </div>
        </section>
    );
}

/** Previous, Help, and Next. A body child after the guide, so it sticks to the bottom of the
    screen while reading and stops above the footer at the end of the page. */
function StaticStepBar({ t, step, nextLabel, flow, label }: { t: (key: string) => string; step: WizardStep; nextLabel: string; flow: WizardFlow; label: string }) {
    const neighbors = wizardNeighbors(step, flow);
    const nextDestination = neighbors.next.view === "wizard" ? t(sectionsById.get(neighbors.next.step)?.titleKey ?? "ui.finish") : t("ui.finish");
    return (
        <nav className="linux-wizard-bar z-20 flex flex-nowrap items-stretch justify-center px-3 py-3" aria-label={label}>
            <div className="linux-wizard-bar-inner">
            {neighbors.previous && (
                <a rel="prefetch" className={`${goldButton} wizard-btn wizard-btn-prev no-underline`} href={neighbors.previous.view === "wizard" ? stepHref(neighbors.previous.step, flow) : guideHref(routePath(neighbors.previous))} aria-label={t("ui.previous")} title={t("ui.previous")}>
                    <Icon name="chevron" className="wizard-btn-icon wizard-btn-icon-prev" />
                    <span className="wizard-btn-label">{t("ui.previous")}</span>
                </a>
            )}
            <a rel="prefetch" className={`${goldButton} wizard-btn wizard-btn-help no-underline`} href={`${guideHref("/linux/checklist")}#sec-troubleshooting`} aria-label={t("ui.help")} title={t("ui.help")}>
                <Icon name="help" className="wizard-btn-icon" />
                <span className="wizard-btn-label">{t("ui.help")}</span>
            </a>
            <a rel="prefetch" className={`${primaryButton} wizard-btn wizard-btn-next no-underline`} href={neighbors.next.view === "wizard" ? stepHref(neighbors.next.step, flow) : guideHref(routePath(neighbors.next))} aria-label={nextLabel} title={nextLabel}>
                <span className="wizard-btn-next-text">
                    <span className="wizard-next-full">{nextLabel}</span>
                    <span className="wizard-next-short">{nextDestination}</span>
                </span>
            </a>
            </div>
        </nav>
    );
}

function StaticDone({ t }: { t: (key: string) => string }) {
    return (
        <section className="guide-stage" aria-labelledby="done-title">
            <div className={pageFrame}>
                <h1 id="done-title" tabIndex={-1} className={titleClass}>{t("ui.doneTitle")}</h1>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.doneBody")}</p>
                <p className="mt-4 max-w-xl text-foreground">{t("ui.doneRecap")}</p>
                <div className="mt-6 flex flex-wrap gap-3">
                    <a rel="prefetch" className={`${goldButton} no-underline`} href={`${guideHref("/linux/checklist")}#sec-troubleshooting`}>{t("section.troubleshooting.title")}</a>
                    <a rel="prefetch" className={`${primaryButton} no-underline`} href={guideHref("/linux/faq")}>{t("section.faq.title")}</a>
                </div>
            </div>
        </section>
    );
}
