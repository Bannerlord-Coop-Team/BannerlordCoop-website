import { Check, ChevronDown, Copy } from "lucide-react";
import type { GuideCtx } from "./guide-ctx";
import type { Block } from "./guide-content";
import manifest from "./content/scripts-manifest.json";
import { highlight, planListing } from "./highlight";
import { hasCleanReport } from "./published-report";
import { scriptText } from "./script-text";
import { cx, glassCard } from "./guide-styles";
import { LangIcon } from "./lang-icons";
import { StaticRich, TermPopover } from "./static-inline";

/** Looks up the published file for a listing. Missing output is a build error. */
export function publishedFile(id: string) {
    const entry = manifest.scripts.find((item) => item.id === id);
    if (!entry) throw new Error(`Missing published script: ${id}`);
    return entry;
}

/** The VirusTotal badge for a listing that still has a clean report. */
export function publishedScript(id: string) {
    const entry = publishedFile(id);
    return hasCleanReport(entry) ? entry : null;
}

/** A script listing with a copy button the page script wires up. The copied text is the published file, with nothing added. */
export function StaticCode({ block, ctx }: { block: Extract<Block, { type: "code" }>; ctx: GuideCtx }) {
    return <CodeFigure block={block} source={scriptText(block.id)} ctx={ctx} />;
}

/** Language id used for highlighting and icons, taken from a field or the lang key suffix. */
export function languageId(block: Extract<Block, { type: "code" }>): string {
    return (block.lang ?? block.langKey.slice("code.lang.".length)).toLowerCase();
}

/** Renders one highlighted listing. Collapse is the only fold; every line is already in the HTML. */
export function CodeFigure({ block, source, ctx }: { block: Extract<Block, { type: "code" }>; source: string; ctx: GuideCtx }) {
    const { t } = ctx;
    const { id, title, oneshot, download, langKey } = block;
    const lang = languageId(block);
    const badge = publishedScript(id);
    const marker = badge ? (
        <a className="code-bar-item code-trust-mark no-underline" href={badge.virusTotalUrl} data-virustotal data-script-id={id} data-sha256={badge.sha256} aria-label={t("ui.virusTotalLabel")} target="_blank" rel="noopener noreferrer">
            <span className="code-trust-name">VirusTotal</span>
            <Check className="code-trust-tick" aria-hidden="true" />
        </a>
    ) : null;
    const caption = <StaticRich text={title} ctx={ctx} />;
    const plan = planListing(source, oneshot);
    const tokens = highlight(source, lang.toLowerCase());
    const listing = (
        <pre id={id} tabIndex={0} data-raw={source} className={cx("linux-code m-0 overflow-x-hidden bg-surface p-4 font-mono text-[0.92rem] leading-normal text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold")}>
            <code>
                {tokens.map((token, index) => <span key={index} className={`tok-${token.kind}`}>{token.text}</span>)}
            </code>
        </pre>
    );
    return (
        <figure className={cx(glassCard, "my-4 overflow-visible", oneshot && "border-gold/45")} data-collapsed={plan.collapsed ? "" : undefined}>
            <figcaption className="code-bar flex flex-nowrap items-center gap-x-1 border-b border-white/10 bg-white/5 pl-3">
                <span className="code-bar-title min-w-0 flex-1 py-2">{caption}</span>
                <span className="code-actions ml-auto flex flex-nowrap items-center justify-end">
                    {marker}
                    <span className="code-bar-item code-lang"><LangIcon name={lang} /><TermPopover idPart={`code-lang-${id}`} label={t(langKey)} title={t(langKey)} definition={t(langKey.replace("code.lang.", "code.langHelp."))} detail={t(`code.blockHelp.${id}`)} /></span>
                    {download && (
                        <a className="code-bar-item code-bar-link no-underline" href={download.href} download={download.filename} title={t(download.titleKey)}>{t(download.labelKey)}</a>
                    )}
                    <button type="button" className="code-bar-item code-fold" aria-expanded={plan.collapsed ? "false" : "true"} aria-controls={id} aria-label={plan.collapsed ? t("ui.expand") : t("ui.collapse")} data-expand={t("ui.expand")} data-collapse={t("ui.collapse")}>
                        <ChevronDown className="code-fold-icon" aria-hidden="true" />
                    </button>
                    <button type="button" className="code-bar-item code-copy" data-copy={id} data-label={t("ui.copy")} data-copied={t("ui.copied")} data-failed={t("ui.copyFailed")} aria-label={t("ui.copy")}>
                        <span className="code-copy-icons" aria-hidden="true">
                            <Copy className="code-copy-glyph code-copy-idle" aria-hidden="true" />
                            <Check className="code-copy-glyph code-copy-ok" aria-hidden="true" />
                        </span>
                        <span className="sr-only code-copy-live" aria-live="polite" />
                    </button>
                </span>
            </figcaption>
            <div className="code-body" style={{ contentVisibility: "auto" }}>
                <div className="code-body-clip">
                    {listing}
                </div>
            </div>
        </figure>
    );
}
