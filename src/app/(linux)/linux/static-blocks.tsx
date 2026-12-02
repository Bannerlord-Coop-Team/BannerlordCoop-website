import { Suspense, useId } from "react";
import { AI_FAQ_ID, FAQ_SECTION, sectionsById, type Block, type Distro, type GuideTab, type Section } from "./guide-model";
import type { GuideCtx } from "./guide-ctx";
import { StaticRich } from "./static-inline";
import { StaticCode } from "./code-figure";
import { cx, glassCard, PARAGRAPH_ROLE_CLASS, sectionTitleClass } from "./guide-styles";
import { HAND_SECTIONS } from "./hand-sections";

export type { GuideCtx } from "./guide-ctx";

/** Renders the FAQ answers without a client component. */
export function StaticSection({ section, ctx }: { section: Section; ctx: GuideCtx }) {
    const { t } = ctx;
    return (
        <div className="border-b border-white/10 py-6" id={`sec-${section.id}`}>
            <h1 className={sectionTitleClass} id="manual-title" tabIndex={-1}>{t(section.titleKey)}</h1>
            <div className="linux-flow mt-4">
                <StaticBlocks blocks={hoistWarnings(section.blocks)} ctx={ctx} />
            </div>
        </div>
    );
}

/** Puts warning callouts ahead of the other blocks in a step. */
function hoistWarnings(blocks: Block[]): Block[] {
    const warnings = blocks.filter((block) => block.type === "callout" && block.kind === "warn");
    const rest = blocks.filter((block) => !(block.type === "callout" && block.kind === "warn"));
    return [...warnings, ...rest];
}

/** A listing that flushes after the surrounding prose, used on the one-shot page. */
async function DeferredCode({ block, ctx }: { block: Extract<Block, { type: "code" }>; ctx: GuideCtx }) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return <StaticCode block={block} ctx={ctx} />;
}

function MaybeDeferredCode({ block, ctx }: { block: Extract<Block, { type: "code" }>; ctx: GuideCtx }) {
    if (!ctx.deferCode) return <StaticCode block={block} ctx={ctx} />;
    return (
        <Suspense fallback={null}>
            <DeferredCode block={block} ctx={ctx} />
        </Suspense>
    );
}

const stackLabel = "mt-6 mb-2 font-label text-sm font-semibold tracking-[0.08em] text-gold";
const flowLabel = "mt-6 mb-2 font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold";

/** One section in task order: lead, prerequisites, steps, check, recovery, then optional extras. */
function StaticFlow({ block, ctx }: { block: Extract<Block, { type: "flow" }>; ctx: GuideCtx }) {
    const { t } = ctx;
    return (
        <div className="linux-flow-steps">
            {block.lead && <p className="leading-relaxed"><StaticRich text={block.lead} ctx={ctx} /></p>}
            {block.before && block.before.length > 0 && (
                <div>
                    <p className={stackLabel}>{t("ui.beforeYouStart")}</p>
                    <div className="linux-block-stack">
                        <StaticBlocks blocks={block.before} ctx={ctx} />
                    </div>
                </div>
            )}
            <ol className="step-cards my-4 grid gap-2 p-0">
                {block.steps.map((step, stepIndex) => (
                    <li key={stepIndex} className={`${glassCard} relative min-h-12 py-3 pl-14 pr-3`}>
                        {step.action && <div className="leading-relaxed"><StaticRich text={step.action} ctx={ctx} /></div>}
                        {step.blocks && step.blocks.length > 0 && <div className="step-follow"><StaticBlocks blocks={step.blocks} ctx={ctx} /></div>}
                        {step.note && <p className="mt-2 leading-relaxed"><StaticRich text={step.note} ctx={ctx} /></p>}
                    </li>
                ))}
            </ol>
            {block.check && block.check.length > 0 && (
                <div>
                    <p className={flowLabel}>{t("notes.checkItWorked")}</p>
                    <StaticBlocks blocks={block.check} ctx={ctx} />
                </div>
            )}
            {block.recover && (
                <div className="linux-note">
                    <p className="linux-note-label">{t("notes.ifItStops")}</p>
                    <p>{block.recover === "script" ? t("notes.ifItStopsBody") : t("notes.ifCommandStops")}</p>
                </div>
            )}
            {block.extra && block.extra.length > 0 && (
                <div>
                    <StaticBlocks blocks={block.extra} ctx={ctx} />
                </div>
            )}
        </div>
    );
}

/** Ordered instructions. English pages use the same numbered glass card for every list. */
function StepCards({ items, ctx }: { items: import("./guide-content").RichText[]; ctx: GuideCtx }) {
    return (
        <ol className="step-cards my-0 grid gap-2 p-0">
            {items.map((item, itemIndex) => (
                <li key={itemIndex} className={`${glassCard} relative min-h-12 py-3 pl-14 pr-3`}>
                    <StaticRich text={item} ctx={ctx} />
                </li>
            ))}
        </ol>
    );
}

/** Renders guide blocks without a client component. */
function StaticBlocks({ blocks, ctx, flat = false }: { blocks: Block[]; ctx: GuideCtx; flat?: boolean }) {
    const { t, distro, alone } = ctx;
    return (
        <>
            {blocks.map((block, index) => {
                switch (block.type) {
                    case "p":
                        return <p key={index} className={cx("leading-relaxed", block.role && PARAGRAPH_ROLE_CLASS[block.role])}><StaticRich text={block.c} ctx={ctx} /></p>;
                    case "h3": {
                        const Heading = alone ? "h2" : "h3";
                        return <Heading key={index} className="font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold"><StaticRich text={block.c} ctx={ctx} /></Heading>;
                    }
                    case "ul":
                    case "ol":
                        if (flat) return <div key={index} className="grid gap-2">{block.items.map((item, itemIndex) => <p key={itemIndex} className="m-0 leading-relaxed"><StaticRich text={item} ctx={ctx} /></p>)}</div>;
                        if (block.className === "step-cards" || block.type === "ol") return <StepCards key={index} items={block.items} ctx={ctx} />;
                        return <ul key={index} className="list-disc space-y-1 pl-5">{block.items.map((item, itemIndex) => <li key={itemIndex}><StaticRich text={item} ctx={ctx} /></li>)}</ul>;
                    case "callout":
                        return (
                            <div key={index} id={block.id} className="linux-note linux-callout">
                                <p className="linux-note-label">{t(block.titleKey)}</p>
                                <StaticBlocks blocks={block.blocks} ctx={ctx} flat />
                            </div>
                        );
                    case "tabs":
                        return <StaticTabs key={index} block={block} ctx={ctx} />;
                    case "details":
                        return (
                            <details key={index} id={block.id} className={cx(glassCard, "my-2 px-4")}>
                                <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">
                                    <StaticRich text={block.summary} ctx={ctx} />
                                    {block.id === AI_FAQ_ID ? <span className="font-normal text-foreground-muted">· {t("notes.optionalTime")}</span> : null}
                                </summary>
                                <div className="pb-3"><StaticBlocks blocks={block.blocks} ctx={ctx} /></div>
                            </details>
                        );
                    case "sectionRefs":
                        if (block.when === "alone" && !alone) return null;
                        return (
                            <details key={index} className={`${glassCard} my-2 px-4`}>
                                <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">{t("notes.handSummary")}</summary>
                                {block.ids.map((id) => {
                                    const section = sectionsById.get(id);
                                    if (!section) throw new Error(`Missing folded section: ${id}`);
                                    return (
                                        <section key={id} className="mt-4 border-t border-white/10 pt-3">
                                            <h3 className="font-label text-sm font-semibold uppercase tracking-[0.08em] text-gold">{t(section.titleKey)}</h3>
                                            {HAND_SECTIONS.has(id) ? <p className="mb-3 text-foreground">{t("notes.skipIfScript")}</p> : null}
                                            <StaticBlocks blocks={hoistWarnings(section.blocks)} ctx={ctx} />
                                        </section>
                                    );
                                })}
                            </details>
                        );
                    case "table":
                        return <StaticTable key={index} block={block} ctx={ctx} />;
                    case "dl":
                        return (
                            <dl key={index} className="my-4 grid gap-2">
                                {block.items.map((item, itemIndex) => (
                                    <div key={itemIndex} className="grid gap-1 sm:grid-cols-[minmax(8rem,auto)_1fr] sm:gap-4">
                                        <dt className="font-semibold"><StaticRich text={item.dt} ctx={ctx} /></dt>
                                        <dd className="m-0 text-foreground"><StaticRich text={item.dd} ctx={ctx} /></dd>
                                    </div>
                                ))}
                            </dl>
                        );
                    case "field":
                        return (
                            <label key={index} className="my-3 grid gap-2">
                                <StaticRich text={block.label} ctx={ctx} />
                                <input className="min-h-11 w-full max-w-md rounded border border-white/15 bg-surface px-3 text-foreground" type="text" placeholder={block.placeholder} autoComplete="off" />
                            </label>
                        );
                    case "flow":
                        return <StaticFlow key={index} block={block} ctx={ctx} />;
                    case "columns":
                        return (
                            <div key={index} className="linux-columns">
                                {block.columns.map((column, columnIndex) => (
                                    <div key={columnIndex} className="linux-note"><StaticBlocks blocks={column.blocks} ctx={ctx} flat /></div>
                                ))}
                            </div>
                        );
                    case "code":
                        if (distro && block.distros && !block.distros.includes(distro.id)) return null;
                        if (block.optional) {
                            return (
                                <details key={index} className={cx(glassCard, "my-2 px-4")}>
                                    <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">
                                        <span><StaticRich text={block.title} ctx={ctx} /></span>
                                        <span className="font-normal text-foreground-muted">· {t("notes.optionalTime")}</span>
                                    </summary>
                                    <div className="pb-3"><MaybeDeferredCode block={block} ctx={ctx} /></div>
                                </details>
                            );
                        }
                        return <MaybeDeferredCode key={index} block={block} ctx={ctx} />;
                    default: {
                        const unreachable: never = block;
                        throw new Error(`Unknown block: ${(unreachable as { type?: string }).type ?? "missing"}`);
                    }
                }
            })}
        </>
    );
}

/** True when a tab has no distro constraint, or it matches the chosen distro. */
function tabMatches(tab: GuideTab, distro: Distro | null): boolean {
    if (!distro) return true;
    if (tab.scripts) return tab.scripts.includes(distro.id);
    if (tab.script) return tab.script === distro.id;
    if (tab.families) return tab.families.includes(distro.family);
    return true;
}

/** A labelled table whose cells keep the same inline rendering as the surrounding copy. */
function StaticTable({ block, ctx }: { block: Extract<Block, { type: "table" }>; ctx: GuideCtx }) {
    const { t } = ctx;
    const headers = block.headerKeys.map((key) => t(key));
    return (
        <table id={block.id} className="my-4 w-full border-collapse text-left">
            <thead>
                <tr>{headers.map((header) => <th key={header} scope="col" className="border-b border-white/10 bg-[#0d0e0b] px-2 py-2 font-label text-sm font-semibold uppercase tracking-[0.22em] text-foreground">{header}</th>)}</tr>
            </thead>
            <tbody>
                {block.rows.map((row, rowIndex) => (
                    <tr key={row.id || rowIndex} id={row.id}>
                        {row.cells.map((cell, cellIndex) => (
                            <td key={cellIndex} data-label={headers[cellIndex] || ""} className="border-b border-white/10 px-2 py-2 align-top"><StaticRich text={cell} ctx={ctx} /></td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}


/** Distro-scoped tabs show only the matching panel. Other sets use radio buttons, so no script is required. */
function StaticTabs({ block, ctx }: { block: Extract<Block, { type: "tabs" }>; ctx: GuideCtx }) {
    const { t, distro } = ctx;
    const id = `tabg-${useId().replace(/:/g, "")}`;
    const selective = block.tabs.some((tab) => tab.script || tab.scripts || tab.families);
    if (selective) {
        const tabs = block.tabs.filter((tab) => tabMatches(tab, distro));
        if (!tabs.length) return null;
        return (
            <div>
                {tabs.map((tab) => (
                    <div key={tab.labelKey} role="group" aria-label={t(tab.labelKey)}>
                        <StaticBlocks blocks={tab.blocks} ctx={ctx} />
                    </div>
                ))}
            </div>
        );
    }
    const visible = block.tabs;
    if (block.layout === "stack") {
        const [first, ...rest] = visible;
        if (!first) return null;
        return (
            <div className="linux-stack">
                <p className="mb-2 font-label text-sm font-semibold tracking-[0.08em] text-gold">{t("ui.recommended")}</p>
                <p className="mb-2 font-semibold">{t(first.labelKey)}</p>
                <StaticBlocks blocks={first.blocks} ctx={ctx} />
                {rest.length > 0 && (
                    <>
                        <p className={stackLabel}>{t("ui.alternatives")}</p>
                        {rest.map((tab) => (
                            <div key={tab.labelKey} className="linux-stack-item">
                                <p className="mb-2 font-semibold">{t(tab.labelKey)}</p>
                                <StaticBlocks blocks={tab.blocks} ctx={ctx} />
                            </div>
                        ))}
                    </>
                )}
            </div>
        );
    }
    return (
        <div className="linux-tabs">
            {visible.map((tab, position) => (
                <input key={tab.labelKey} className="linux-tab-input" type="radio" name={id} id={`${id}-${position}`} defaultChecked={position === 0} />
            ))}
            <div role="group" aria-label={t(block.labelKey)} className="linux-tablist mb-3 flex flex-wrap gap-1 border-b border-white/10">
                {visible.map((tab, position) => (
                    <label key={tab.labelKey} htmlFor={`${id}-${position}`} className="min-h-12 cursor-pointer border-0 border-b-2 border-transparent px-3 text-foreground">{t(tab.labelKey)}</label>
                ))}
            </div>
            <div className="linux-tab-panels">
                {visible.map((tab, position) => (
                    <div key={tab.labelKey} id={`${id}-panel-${position}`}>
                        <StaticBlocks blocks={tab.blocks} ctx={ctx} />
                    </div>
                ))}
            </div>
        </div>
    );
}

/** One guide section. The wizard and a focused manual page use the page heading. Checklist stages are numbered disclosures. */
export function StaticGuideSection({ section, ctx, wizard = false, stageIndex = null }: { section: Section; ctx: GuideCtx; wizard?: boolean; stageIndex?: number | null }) {
    const { t } = ctx;
    const alone = ctx.alone || wizard;
    const pageHeading = wizard || alone;
    const Heading = pageHeading ? "h1" : "h2";
    const body = (
        <>
            {HAND_SECTIONS.has(section.id) ? <p className="mb-3 text-foreground">{t("notes.skipIfScript")}</p> : null}
            <StaticBlocks blocks={section.blocks} ctx={{ ...ctx, alone }} />
        </>
    );
    if (stageIndex != null) {
        return (
            <details id={`sec-${section.id}`} className="linux-stage border-b border-white/10" open={stageIndex === 0}>
                <summary>
                    <span className="linux-stage-num">{stageIndex + 1}</span>
                    <Heading className={sectionTitleClass}>{t(section.titleKey)}</Heading>
                </summary>
                <div className="linux-flow linux-stage-body mt-2">{body}</div>
            </details>
        );
    }
    return (
        <div className={wizard ? undefined : "border-b border-white/10 py-6"} id={wizard ? undefined : `sec-${section.id}`}>
            <Heading className={sectionTitleClass} id={wizard ? "wizard-title" : alone ? "manual-title" : undefined} tabIndex={pageHeading ? -1 : undefined}>{t(section.titleKey)}</Heading>
            <div className="linux-flow mt-4">{body}</div>
        </div>
    );
}

/** The FAQ section from the content tree. Missing content is a build error. */
export function faqSection(): Section {
    const section = sectionsById.get(FAQ_SECTION);
    if (!section) throw new Error(`Missing section: ${FAQ_SECTION}`);
    return section;
}
