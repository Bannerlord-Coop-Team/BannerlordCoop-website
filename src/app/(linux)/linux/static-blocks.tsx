import { useId, type ReactNode } from "react";
import type { Translator } from "@/app/lib/localization/types";
import { FAQ_SECTION, sectionsById, type Block, type Distro, type GuideTab, type Inline, type Section } from "./guide-model";
import { COPY_RESET_MS, cx, glassCard, PARAGRAPH_ROLE_CLASS, sectionTitleClass } from "./guide-styles";
import { HAND_SECTIONS, OPTIONAL_CODES } from "./english-code";
import { codeMatchesDistro } from "./distro-choice";
import manifest from "./content/scripts-manifest.json";
import { highlight, type Token } from "./highlight";
import { inlineVisible, isPunctuationJoin, needsBoundarySpace } from "./inline-flow";
import { scriptText } from "./script-text";
import { LangIcon } from "./lang-icons";
import { Icon } from "./icons";

type Translate = Translator["t"];

/** Renders the FAQ answers without a client component. */
export function StaticSection({ section, t, englishNotes = false, compactLayout = false }: { section: Section; t: Translate; englishNotes?: boolean; compactLayout?: boolean }) {
    return (
        <div className="border-b border-white/10 py-6" id={`sec-${section.id}`}>
            <h1 className={sectionTitleClass} id="manual-title" tabIndex={-1}>{t(section.titleKey)}</h1>
            <div className={compactLayout ? "linux-flow mt-4" : "mt-4"}>
                <StaticBlocks blocks={hoistWarnings(section.blocks)} t={t} englishNotes={englishNotes} compactLayout={compactLayout} />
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

const stackLabel = "mt-6 mb-2 font-label text-sm font-semibold tracking-[0.08em] text-gold";
const beforeYouStartLabel = "mt-6 mb-2 font-label text-sm font-semibold tracking-[0.08em] text-gold";
const flowLabel = "mt-6 mb-2 font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold";

/** One section in task order: lead, prerequisites, steps, check, recovery, then optional extras. */
function StaticFlow({ block, t, distro, alone, englishNotes, compactLayout }: { block: Extract<Block, { type: "flow" }>; t: Translate; distro: Distro | null; alone: boolean; englishNotes: boolean; compactLayout: boolean }) {
    return (
        <div className="linux-flow-steps">
            {block.lead && <p className="leading-relaxed"><StaticInline nodes={block.lead} t={t} /></p>}
            {block.before && block.before.length > 0 && (
                <div>
                    <p className={beforeYouStartLabel}>{t("ui.beforeYouStart")}</p>
                    <div className="linux-block-stack">
                        <StaticBlocks blocks={block.before} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                    </div>
                </div>
            )}
            <ol className="step-cards my-4 grid gap-2 p-0">
                {block.steps.map((step, stepIndex) => (
                    <li key={stepIndex} className={`${glassCard} relative min-h-12 py-3 pl-14 pr-3`}>
                        {step.action.length > 0 && <div className="leading-relaxed"><StaticInline nodes={step.action} t={t} /></div>}
                        {step.blocks && step.blocks.length > 0 && <div className="step-follow"><StaticBlocks blocks={step.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} /></div>}
                        {step.note && step.note.length > 0 && <p className="mt-2 leading-relaxed"><StaticInline nodes={step.note} t={t} /></p>}
                    </li>
                ))}
            </ol>
            {block.check && block.check.length > 0 && (
                <div>
                    <p className={flowLabel}>{t("notes.checkItWorked")}</p>
                    <StaticBlocks blocks={block.check} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                </div>
            )}
            {block.recover && englishNotes && (
                <div className="linux-note">
                    <p className="linux-note-label">{t("notes.ifItStops")}</p>
                    <p>{block.recover === "script" ? t("notes.ifItStopsBody") : t("notes.ifCommandStops")}</p>
                </div>
            )}
            {block.extra && block.extra.length > 0 && (
                <div>
                    <StaticBlocks blocks={block.extra} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                </div>
            )}
        </div>
    );
}

/** Ordered instructions. English pages use the same numbered glass card for every list. */
function StepCards({ items, t }: { items: Inline[][]; t: Translate }) {
    return (
        <ol className="step-cards my-0 grid gap-2 p-0">
            {items.map((item, itemIndex) => (
                <li key={itemIndex} className={`${glassCard} relative min-h-12 py-3 pl-14 pr-3`}>
                    <StaticInline nodes={item} t={t} />
                </li>
            ))}
        </ol>
    );
}

/** Renders guide blocks without a client component. */
function StaticBlocks({ blocks, t, distro = null, alone = false, englishNotes = false, compactLayout = false, flat = false, deferCode = false }: { blocks: Block[]; t: Translate; distro?: Distro | null; alone?: boolean; englishNotes?: boolean; compactLayout?: boolean; flat?: boolean; deferCode?: boolean }) {
    return (
        <>
            {blocks.map((block, index) => {
                switch (block.type) {
                    case "p":
                        return <p key={index} className={cx("leading-relaxed", block.role && PARAGRAPH_ROLE_CLASS[block.role])}><StaticInline nodes={block.c} t={t} /></p>;
                    case "h3": {
                        const Heading = alone ? "h2" : "h3";
                        return <Heading key={index} className="font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold"><StaticInline nodes={block.c} t={t} /></Heading>;
                    }
                    case "ul":
                    case "ol":
                        if (flat) return <div key={index} className="grid gap-2">{block.items.map((item, itemIndex) => <p key={itemIndex} className="m-0 leading-relaxed"><StaticInline nodes={item} t={t} /></p>)}</div>;
                        if (block.className === "step-cards" || (compactLayout && block.type === "ol")) return <StepCards key={index} items={block.items} t={t} />;
                        return block.type === "ul"
                            ? <ul key={index} className="list-disc space-y-1 pl-5">{block.items.map((item, itemIndex) => <li key={itemIndex}><StaticInline nodes={item} t={t} /></li>)}</ul>
                            : <ol key={index} className="list-decimal space-y-1 pl-5">{block.items.map((item, itemIndex) => <li key={itemIndex}><StaticInline nodes={item} t={t} /></li>)}</ol>;
                    case "callout": {
                        if (compactLayout) {
                            return (
                                <div key={index} id={block.id} className="linux-note linux-callout">
                                    <p className="linux-note-label">{t(block.titleKey)}</p>
                                    <StaticBlocks blocks={block.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} flat />
                                </div>
                            );
                        }
                        return (
                            <div key={index} id={block.id} className="linux-callout my-4 border border-white/20 bg-surface px-4 py-3 text-foreground">
                                <p className={cx("mb-1 font-label text-sm font-semibold uppercase tracking-[0.08em]", calloutTone(block.kind))}>{t(block.titleKey)}</p>
                                <StaticBlocks blocks={block.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                            </div>
                        );
                    }
                    case "tabs":
                        return <StaticTabs key={index} block={block} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />;
                    case "details":
                        return (
                            <details key={index} id={block.id} className={cx(glassCard, "my-2 px-4")}>
                                <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">
                                    <StaticInline nodes={block.summary} t={t} />
                                    {englishNotes && block.id === "faq-ai-assistant" ? <span className="font-normal text-foreground-muted">· {t("notes.optionalTime")}</span> : null}
                                </summary>
                                <div className="pb-3"><StaticBlocks blocks={block.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} /></div>
                            </details>
                        );
                    case "sectionRefs":
                        if (block.when === "alone" && !alone) return null;
                        return (
                            <details key={index} className={`${glassCard} my-2 px-4`}>
                                <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">{englishNotes ? t("notes.handSummary") : <StaticInline nodes={block.summary} t={t} />}</summary>
                                {block.ids.map((id) => {
                                    const section = sectionsById.get(id);
                                    if (!section) throw new Error(`Missing folded section: ${id}`);
                                    return (
                                        <section key={id} className="mt-4 border-t border-white/10 pt-3">
                                            <h3 className="font-label text-sm font-semibold uppercase tracking-[0.08em] text-gold">{t(section.titleKey)}</h3>
                                            {englishNotes && HAND_SECTIONS.has(id) ? <p className="mb-3 text-foreground">{t("notes.skipIfScript")}</p> : null}
                                            <StaticBlocks blocks={hoistWarnings(section.blocks)} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                                        </section>
                                    );
                                })}
                            </details>
                        );
                    case "table":
                        return <StaticTable key={index} block={block} t={t} />;
                    case "dl":
                        return (
                            <dl key={index} className="my-4 grid gap-2">
                                {block.items.map((item, itemIndex) => (
                                    <div key={itemIndex} className="grid gap-1 sm:grid-cols-[minmax(8rem,auto)_1fr] sm:gap-4">
                                        <dt className="font-semibold"><StaticInline nodes={item.dt} t={t} /></dt>
                                        <dd className="m-0 text-foreground"><StaticInline nodes={item.dd} t={t} /></dd>
                                    </div>
                                ))}
                            </dl>
                        );
                    case "field":
                        return (
                            <label key={index} className="my-3 grid gap-2">
                                <StaticInline nodes={block.label} t={t} />
                                <input className="min-h-11 w-full max-w-md rounded border border-white/15 bg-surface px-3 text-foreground" type="text" placeholder={block.placeholder} autoComplete="off" />
                            </label>
                        );
                    case "flow":
                        return <StaticFlow key={index} block={block} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />;
                    case "columns":
                        if (compactLayout) {
                            return (
                                <div key={index} className="linux-columns">
                                    {block.columns.map((column, columnIndex) => (
                                        <div key={columnIndex} className="linux-note"><StaticBlocks blocks={column.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} flat /></div>
                                    ))}
                                </div>
                            );
                        }
                        return (
                            <div key={index} className="grid gap-3 sm:grid-cols-2">
                                {block.columns.map((column, columnIndex) => (
                                    <div key={columnIndex} className={`${glassCard} rounded-sm px-4 py-3`}><StaticBlocks blocks={column.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} /></div>
                                ))}
                            </div>
                        );
                    case "code":
                        if (deferCode) return <StaticCode key={index} block={block} t={t} defer />;
                        if (distro && !codeMatchesDistro(block.id, distro.id)) return null;
                        if (englishNotes && OPTIONAL_CODES.has(block.id)) {
                            return (
                                <details key={index} className={cx(glassCard, "my-2 px-4")}>
                                    <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2 font-semibold">
                                        <span><StaticInline nodes={block.title} t={t} /></span>
                                        <span className="font-normal text-foreground-muted">· {t("notes.optionalTime")}</span>
                                    </summary>
                                    <div className="pb-3"><StaticCode block={block} t={t} /></div>
                                </details>
                            );
                        }
                        return <StaticCode key={index} block={block} t={t} />;
                    default: {
                        const unreachable: never = block;
                        throw new Error(`Unknown block: ${(unreachable as { type?: string }).type ?? "missing"}`);
                    }
                }
            })}
        </>
    );
}

/** Inline FAQ prose. Spaces between pieces are kept, and a slash stays with its terms. */
function StaticInline({ nodes, t }: { nodes: Inline[]; t: Translate }): ReactNode {
    return <>{renderInlineNodes(nodes, t)}</>;
}

function renderInlineNodes(nodes: Inline[], t: Translate): ReactNode[] {
    const out: ReactNode[] = [];
    let previous = "";
    let index = 0;
    while (index < nodes.length) {
        const join = nodes[index + 1]?.t === "text" && nodes[index + 2]?.t === "term"
            && isPunctuationJoin(inlineVisible(nodes[index + 1], t));
        const group = nodes[index].t === "term" && join ? nodes.slice(index, index + 3) : [nodes[index]];
        const visible = group.map((node) => inlineVisible(node, t)).join("");
        if (needsBoundarySpace(previous, visible)) out.push(" ");
        const body = group.map((node, offset) => renderInlineNode(node, t, `${index}-${offset}`));
        out.push(group.length > 1 ? <span key={`keep-${index}`} className="linux-keep">{body}</span> : body[0]);
        previous += `${needsBoundarySpace(previous, visible) ? " " : ""}${visible}`;
        index += group.length;
    }
    return out;
}

function renderInlineNode(node: Inline, t: Translate, key: string): ReactNode {
    switch (node.t) {
        case "text":
            return node.k ? t(node.k) : null;
        case "br":
            return <br key={key} />;
        case "code":
            return <code key={key} className="font-mono">{node.k ? t(node.k) : node.v}</code>;
        case "strong":
            return <strong key={key}>{renderInlineNodes(node.c, t)}</strong>;
        case "em":
            return <em key={key}>{renderInlineNodes(node.c, t)}</em>;
        case "a": {
            const external = node.href.startsWith("http");
            return <a key={key} href={node.href} className="text-gold underline decoration-1 underline-offset-4" target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>{renderInlineNodes(node.c, t)}</a>;
        }
        case "term": {
            const id = `${node.termKey}:${node.defKey}`.replace(/[^a-zA-Z0-9_-]/g, "-");
            return <TermPopover key={key} idPart={id} label={t(node.labelKey ?? node.termKey)} title={t(node.termKey)} definition={t(node.defKey)} />;
        }
        default:
            return null;
    }
}

/** A glossary term: dotted button, and a popover that opens on hover, focus or tap. Shared by prose and code headers. */
function TermPopover({ idPart, label, title, definition, detail }: { idPart: string; label: string; title: string; definition: string; detail?: string }) {
    const popoverId = `linux-term-${idPart}-${useId().replace(/:/g, "")}`;
    return (
        <span>
            <button
                type="button"
                id={`linux-term-btn-${popoverId}`}
                className="linux-term-btn cursor-help border-0 bg-transparent p-0 font-inherit text-inherit underline decoration-dotted decoration-gold underline-offset-[3px]"
                aria-controls={popoverId}
                popoverTarget={popoverId}
                popoverTargetAction="toggle"
                data-term=""
            >
                {label}
            </button>
            <span
                id={popoverId}
                popover="auto"
                role="dialog"
                tabIndex={-1}
                aria-labelledby={`${popoverId}-title`}
                className="linux-term fixed z-40 max-w-[min(22rem,calc(100vw-24px))] rounded-lg border border-gold/45 bg-[#11120e] p-3 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_10px_28px_rgba(0,0,0,0.4)]"
            >
                <span id={`${popoverId}-title`} className="mb-1 block font-label text-sm font-semibold uppercase tracking-[0.22em] text-gold">{title}</span>
                <span className="block">{definition}</span>
                {detail ? <span className="mt-2 block">{detail}</span> : null}
            </span>
        </span>
    );
}

/** A code block whose exact published file has a clean VirusTotal report. A flagged report never earns the badge. */
function publishedScript(id: string) {
    const entry = manifest.scripts.find((item) => item.id === id && item.sha256 && item.virusTotalUrl?.endsWith(item.sha256) && /^0\/[1-9]\d*$/.test(item.detections ?? "") && item.analysed);
    return entry ?? null;
}

/** Listings with at least this many lines wait for the second layout step. */
const DEFER_LINES = 60;

/** A script listing with a copy button the page script wires up. The copied text is the published file, with nothing added. */
function StaticCode({ block, t, defer = false }: { block: Extract<Block, { type: "code" }>; t: Translate; defer?: boolean }) {
    const source = defer ? "" : scriptText(block.id);
    return <CodeFigure block={block} source={source} t={t} defer={defer} />;
}

/** Visible lines kept in the first layout; the rest is painted when it nears the screen. */
const HEAD_LINES = 24;

/** Oneshots and listings longer than this start fully collapsed; short blocks start open. */
const COLLAPSE_LINES = 24;

/** Character offset after the first n lines, or the full length when the listing is short. */
function headCharCount(source: string, lines: number): number {
    if (!source) return 0;
    let seen = 0;
    for (let i = 0; i < source.length; i += 1) {
        if (source[i] === "\n") {
            seen += 1;
            if (seen >= lines) return i + 1;
        }
    }
    return source.length;
}

/** Splits already-highlighted tokens so the first-screen and off-screen runs stay character-identical. */
function splitTokens(tokens: Token[], offset: number): { head: Token[]; tail: Token[] } {
    if (offset <= 0) return { head: [], tail: tokens };
    const head: Token[] = [];
    const tail: Token[] = [];
    let used = 0;
    for (const token of tokens) {
        const next = used + token.text.length;
        if (next <= offset) {
            head.push(token);
        } else if (used >= offset) {
            tail.push(token);
        } else {
            const cut = offset - used;
            if (cut > 0) head.push({ kind: token.kind, text: token.text.slice(0, cut) });
            if (cut < token.text.length) tail.push({ kind: token.kind, text: token.text.slice(cut) });
        }
        used = next;
    }
    return { head, tail };
}

function CodeFigure({ block, source, t, defer = false }: { block: Extract<Block, { type: "code" }>; source: string; t: Translate; defer?: boolean }) {
    const { id, title, oneshot, download, langKey } = block;
    const scriptId = block.id;
    const src = defer ? `/linux/scripts/${publishedScript(block.id)?.file ?? `${block.id}.sh`}` : undefined;
    const published = publishedScript(scriptId);
    const marker = published ? (
        <a className="code-bar-item code-trust-mark no-underline" href={published.virusTotalUrl} data-virustotal data-script-id={scriptId} data-sha256={published.sha256} aria-label={t("ui.virusTotalLabel")} target="_blank" rel="noopener noreferrer">
            <span className="code-trust-name">VirusTotal</span>
            <Icon name="check" className="code-trust-tick" />
        </a>
    ) : null;
    const caption = <StaticInline nodes={title} t={t} />;
    const publishedLines = (scriptText(scriptId) || source).split("\n").length;
    const lineCount = (source || scriptText(scriptId)).split("\n").length;
    const deferred = defer || (!oneshot && lineCount >= DEFER_LINES);
    const startCollapsed = oneshot || publishedLines > COLLAPSE_LINES;
    const paintNow = Boolean(source) && !startCollapsed && !deferred;
    const tokens = paintNow ? highlight(source, t(langKey)) : [];
    const headChars = paintNow ? headCharCount(source, HEAD_LINES) : 0;
    const { head, tail } = paintNow ? splitTokens(tokens, headChars) : { head: [] as Token[], tail: [] as Token[] };
    const tailLines = tail.length ? source.slice(headChars).split("\n").length : 0;
    const listing = (
        <pre id={id} tabIndex={0} data-raw={source || undefined} data-src={src} className={cx("linux-code m-0 overflow-x-hidden bg-surface p-4 font-mono text-[0.92rem] leading-normal text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold")}>
            <code>
                {head.map((token, index) => <span key={`h${index}`} className={`tok-${token.kind}`}>{token.text}</span>)}
                {tail.length > 0 ? <span className="linux-code-tail" style={{ containIntrinsicBlockSize: `auto ${Math.max(24, Math.round(tailLines * 2.8 + 4))}rem` }}>{tail.map((token, index) => <span key={`t${index}`} className={`tok-${token.kind}`}>{token.text}</span>)}</span> : null}
            </code>
        </pre>
    );
    return (
        <figure className={cx(glassCard, "my-4 overflow-visible", oneshot && "border-gold/45")} data-collapsed={startCollapsed ? "" : undefined}>
            <figcaption className="code-bar flex flex-nowrap items-center gap-x-1 border-b border-white/10 bg-white/5 pl-3">
                <span className="code-bar-title min-w-0 flex-1 py-2">{caption}</span>
                <span className="code-actions ml-auto flex flex-nowrap items-center justify-end">
                    {marker}
                    <span className="code-bar-item code-lang"><LangIcon name={langKey.replace("code.lang.", "")} /><TermPopover idPart={`code-lang-${scriptId}`} label={t(langKey)} title={t(langKey)} definition={t(langKey.replace("code.lang.", "code.langHelp."))} detail={t(`code.blockHelp.${scriptId}`)} /></span>
                    {download && (
                        <a className="code-bar-item code-bar-link no-underline" href={download.href} download={download.filename} title={t(download.titleKey)}>{t(download.labelKey)}</a>
                    )}
                    <button type="button" className="code-bar-item code-fold" aria-expanded={startCollapsed ? "false" : "true"} aria-controls={id} aria-label={startCollapsed ? t("ui.expand") : t("ui.collapse")} data-expand={t("ui.expand")} data-collapse={t("ui.collapse")}>
                        <Icon name="chevron" className="code-fold-icon" />
                    </button>
                    <button type="button" className="code-bar-item code-copy" data-copy={id} data-label={t("ui.copy")} data-copied={t("ui.copied")} data-failed={t("ui.copyFailed")} data-reset-ok={COPY_RESET_MS.copied} data-reset-fail={COPY_RESET_MS.failed} aria-label={t("ui.copy")}>
                        <span className="code-copy-icons" aria-hidden="true">
                            <Icon name="copy" className="code-copy-glyph code-copy-idle" />
                            <Icon name="check" className="code-copy-glyph code-copy-ok" />
                        </span>
                        <span className="sr-only code-copy-live" aria-live="polite" />
                    </button>
                </span>
            </figcaption>
            <div className="code-body" data-defer={deferred ? "" : undefined} style={deferred ? { containIntrinsicBlockSize: `auto ${Math.round(Math.min(lineCount, HEAD_LINES) * 1.4 + 2)}rem` } : undefined}>
                <div className="code-body-clip">
                    {listing}
                </div>
            </div>
        </figure>
    );
}

function calloutTone(kind: "warn" | "info" | "ok"): string {
    if (kind === "warn") return "text-[#ffd236]";
    if (kind === "ok") return "text-[#5ee9b5]";
    return "text-[#c9b676]";
}

function tabMatches(tab: GuideTab, distro: Distro | null, scoped: boolean): boolean {
    if (!scoped || !distro) return true;
    if (tab.scripts) return tab.scripts.includes(distro.id);
    if (tab.script) return tab.script === distro.id;
    if (tab.families) return tab.families.includes(distro.family);
    return true;
}

function StaticTable({ block, t }: { block: Extract<Block, { type: "table" }>; t: Translate }) {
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
                            <td key={cellIndex} data-label={headers[cellIndex] || ""} className="border-b border-white/10 px-2 py-2 align-top"><StaticInline nodes={cell} t={t} /></td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}


/** Distro-scoped tabs show only the matching panel. Other sets use radio buttons, so no script is required. */
function StaticTabs({ block, t, distro, alone, englishNotes = false, compactLayout = false }: { block: Extract<Block, { type: "tabs" }>; t: Translate; distro: Distro | null; alone: boolean; englishNotes?: boolean; compactLayout?: boolean }) {
    const id = `tabg-${useId().replace(/:/g, "")}`;
    const selective = block.tabs.some((tab) => tab.script || tab.scripts || tab.families);
    if (selective) {
        const tabs = block.tabs;
        return (
            <div>
                {tabs.map((tab) => {
                    const token = [...(tab.scripts ?? []), ...(tab.script ? [tab.script] : [])].map((scriptId) => `script-${scriptId}`).concat((tab.families ?? []).map((family) => `family-${family}`)).join(" ");
                    const active = !distro || tabMatches(tab, distro, true);
                    return (
                        <div key={tab.labelKey} className="distro-panel" data-for={token || "all"} role="group" aria-label={t(tab.labelKey)}>
                            <StaticBlocks blocks={tab.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} deferCode={!active} />
                        </div>
                    );
                })}
            </div>
        );
    }
    const visible = block.tabs.filter((tab) => tabMatches(tab, distro, false));
    if (block.layout === "stack") {
        const [first, ...rest] = visible;
        if (!first) return null;
        return (
            <div className="linux-stack">
                <p className="mb-2 font-label text-sm font-semibold tracking-[0.08em] text-gold">{t("ui.recommended")}</p>
                <p className="mb-2 font-semibold">{t(first.labelKey)}</p>
                <StaticBlocks blocks={first.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                {rest.length > 0 && (
                    <>
                        <p className={stackLabel}>{t("ui.alternatives")}</p>
                        {rest.map((tab) => (
                            <div key={tab.labelKey} className="linux-stack-item">
                                <p className="mb-2 font-semibold">{t(tab.labelKey)}</p>
                                <StaticBlocks blocks={tab.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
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
                        <StaticBlocks blocks={tab.blocks} t={t} distro={distro} alone={alone} englishNotes={englishNotes} compactLayout={compactLayout} />
                    </div>
                ))}
            </div>
        </div>
    );
}

/** One guide section. The wizard and a focused manual page use the page heading. Checklist stages are numbered disclosures. */
export function StaticGuideSection({ section, t, distro = null, wizard = false, alone = false, englishNotes = false, compactLayout = false, stageIndex = null }: { section: Section; t: Translate; distro?: Distro | null; wizard?: boolean; alone?: boolean; englishNotes?: boolean; compactLayout?: boolean; stageIndex?: number | null }) {
    const pageHeading = wizard || alone;
    const Heading = pageHeading ? "h1" : "h2";
    const body = (
        <>
            {englishNotes && HAND_SECTIONS.has(section.id) ? <p className="mb-3 text-foreground">{t("notes.skipIfScript")}</p> : null}
            <StaticBlocks blocks={section.blocks} t={t} distro={distro} alone={alone || wizard} englishNotes={englishNotes} compactLayout={compactLayout} />
        </>
    );
    if (stageIndex != null) {
        return (
            <details id={`sec-${section.id}`} className="linux-stage border-b border-white/10" open={stageIndex === 0}>
                <summary>
                    <span className="linux-stage-num">{stageIndex + 1}</span>
                    <Heading className={sectionTitleClass}>{t(section.titleKey)}</Heading>
                </summary>
                <div className={compactLayout ? "linux-flow linux-stage-body mt-2" : "linux-stage-body mt-2"}>{body}</div>
            </details>
        );
    }
    return (
        <div className={wizard ? undefined : "border-b border-white/10 py-6"} id={wizard ? undefined : `sec-${section.id}`}>
            <Heading className={sectionTitleClass} id={wizard ? "wizard-title" : alone ? "manual-title" : undefined} tabIndex={pageHeading ? -1 : undefined}>{t(section.titleKey)}</Heading>
            <div className={compactLayout ? "linux-flow mt-4" : "mt-4"}>{body}</div>
        </div>
    );
}

/** The FAQ section, or nothing if the content file dropped it. */
export function faqSection(): Section {
    const section = sectionsById.get(FAQ_SECTION);
    if (!section) throw new Error(`Missing section: ${FAQ_SECTION}`);
    return section;
}
