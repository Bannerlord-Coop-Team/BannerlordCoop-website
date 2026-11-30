import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { highlight, tokensToText } from "./highlight";
import { scriptText } from "./script-text";
import snippets from "./content/snippets.json";

const languages = ["Bash", "JSON", "YAML", "Nix", "Dockerfile", "Text", "INI"];

describe("code highlighting", () => {
    it("keeps every script byte-identical", () => {
        for (const id of Object.keys(snippets as Record<string, string>)) {
            const source = scriptText(id);
            for (const language of languages) {
                expect(tokensToText(highlight(source, language)), `${id} ${language}`).toBe(source);
            }
        }
    });

    it("wraps a bash script in token spans", () => {
        const tokens = highlight("echo \"hi\" # note\n", "Bash");
        expect(tokens.some((token) => token.kind === "string")).toBe(true);
        expect(tokens.some((token) => token.kind === "comment")).toBe(true);
        expect(tokensToText(tokens)).toBe("echo \"hi\" # note\n");
    });

    it("merges adjacent tokens and keeps every published bash script byte-identical", () => {
        const files = readdirSync(join(process.cwd(), "public/linux/scripts")).filter((name) => name.endsWith(".sh"));
        expect(files).toHaveLength(41);
        for (const file of files) {
            const source = scriptText(file.replace(/\.sh$/, ""));
            const tokens = highlight(source, "Bash");
            expect(tokensToText(tokens), file).toBe(source);
            for (let index = 1; index < tokens.length; index += 1) {
                expect(tokens[index].kind, file).not.toBe(tokens[index - 1].kind);
            }
        }
    });
});

describe("guide presentation", () => {
    const dir = join(process.cwd(), "src/app/(linux)/linux");
    const css = readFileSync(join(dir, "linux-guide.css"), "utf8");
    const document = readFileSync(join(dir, "static-document.ts"), "utf8");

    it("sticks the step bar above the footer and keeps the tint on the viewport", () => {
        expect(css).toContain("position: fixed;");
        expect(css).toMatch(/\.linux-wizard-bar \{\n  position: sticky;\n  bottom: 0;/);
        expect(css).not.toMatch(/\.linux-wizard-bar \{\n  position: fixed;/);
        expect(css).toMatch(/\.linux-guide::before \{[\s\S]*position: fixed;/);
        expect(css).not.toMatch(/0 0 28px rgba\(170, 151, 96, 0\.72\)/);
        expect(css).toContain("rgba(170, 151, 96, 0.36)");
    });

    it("blocks on the preloaded webfonts", () => {
        expect(document).toContain('font-display:block');
        expect(document).toContain('rel="preload" as="font"');
        expect(document).toContain('crossorigin="anonymous"');
        expect(document).toContain('const fontScript = "";');
        expect(document).toContain('rel="preload" as="font"');
        expect(document).toContain('fetchpriority="high"');
        expect(document).toContain("backdropDecoded");
        expect(document).toContain("SAFETY_MS");
        expect(document).toContain("<noscript>");
        expect(document).toContain("visibility:hidden");
        expect(document).toContain("#linux-boot.linux-boot-out{pointer-events:none");
        expect(document).toContain("data-defer");
        expect(document).toContain("undeferTask");
    });
});

describe("code language helper text", () => {
    it("explains every code language in every locale, translated", async () => {
        const locales = ["en", "de", "es", "fr", "ja", "ko", "pt-BR", "pt-PT", "ru", "tr", "zh-CN"];
        const { readFileSync } = await import("node:fs");
        const load = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), `src/app/lib/localization/dictionaries/${locale}/linux.json`), "utf8")) as Record<string, string>;
        const english = load("en");
        for (const name of ["Bash", "Dockerfile", "INI", "JSON", "Nix", "Text", "YAML"]) {
            expect(english[`code.langHelp.${name}`], name).toBeTruthy();
            for (const locale of locales.slice(1)) {
                const text = load(locale)[`code.langHelp.${name}`];
                expect(text, `${locale} ${name}`).toBeTruthy();
                expect(text, `${locale} ${name}`).not.toBe(english[`code.langHelp.${name}`]);
            }
        }
    });
});

describe("code block helper text", () => {
    it("gives every code block a non-empty, unique description in every locale", async () => {
        const locales = ["en", "de", "es", "fr", "ja", "ko", "pt-BR", "pt-PT", "ru", "tr", "zh-CN"];
        const { readFileSync } = await import("node:fs");
        const { sections } = await import("./guide-model");
        const load = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), `src/app/lib/localization/dictionaries/${locale}/linux.json`), "utf8")) as Record<string, string>;
        const ids: string[] = [];
        const seen = (value: unknown) => {
            if (!value || typeof value !== "object") return;
            if (Array.isArray(value)) {
                value.forEach(seen);
                return;
            }
            const node = value as { type?: string; id?: string };
            if (node.type === "code" && typeof node.id === "string") ids.push(node.id);
            Object.values(value).forEach(seen);
        };
        sections.forEach(seen);
        expect(ids.length).toBeGreaterThan(0);
        const english = load("en");
        const enTexts = ids.map((id) => english[`code.blockHelp.${id}`]);
        for (const [index, id] of ids.entries()) {
            const text = enTexts[index];
            expect(text, id).toBeTruthy();
            expect(text.trim().length, id).toBeGreaterThan(20);
        }
        expect(new Set(enTexts).size, "English descriptions must be unique").toBe(ids.length);
        for (const locale of locales.slice(1)) {
            const dict = load(locale);
            const texts = ids.map((id) => dict[`code.blockHelp.${id}`]);
            for (const [index, id] of ids.entries()) {
                expect(texts[index], `${locale} ${id}`).toBeTruthy();
                expect(texts[index], `${locale} ${id}`).not.toBe(enTexts[index]);
            }
            expect(new Set(texts).size, `${locale} descriptions must be unique`).toBe(ids.length);
        }
    });
});

describe("term popovers and code folding", () => {
    const dir = join(process.cwd(), "src/app/(linux)/linux");
    const css = readFileSync(join(dir, "linux-guide.css"), "utf8");
    const guide = readFileSync(join(dir, "static-guide.tsx"), "utf8");
    const blocks = readFileSync(join(dir, "static-blocks.tsx"), "utf8");

    it("wraps glossary popovers and keeps them inside the viewport", () => {
        expect(css).toContain("max-width: min(22rem, calc(100vw - 24px))");
        expect(css).toContain("white-space: normal");
        expect(css).toContain("overflow-wrap: anywhere");
        expect(css).not.toMatch(/\.linux-term,\s*\.linux-guide \.code-trust-pop \{[^}]*white-space:\s*nowrap/);
        expect(guide).toContain("margin=12");
        expect(guide).toContain("offset=8");
        expect(guide).toContain("calc(100vw - 24px)");
        expect(guide).toContain("overflowWrap");
    });

    it("gives every code block an accessible expand and collapse control", () => {
        expect(blocks).toContain("code-fold");
        expect(blocks).toContain("aria-expanded");
        expect(blocks).toContain("aria-controls={id}");
        expect(blocks).toContain("data-collapsed");
        expect(blocks).toContain("aria-label={startCollapsed ? t(\"ui.expand\") : t(\"ui.collapse\")}");
        expect(blocks).toContain('name="copy"');
        expect(blocks).toContain('name="chevron"');
        expect(blocks).toContain("ui.virusTotalLabel");
        expect(guide).toContain("setCodeFold");
        expect(guide).toContain("beforeprint");
        expect(guide).toContain("aria-label");
        expect(guide).not.toContain("btn.textContent");
        expect(css).toContain("figure[data-collapsed] .code-body");
        expect(css).toContain("display: none");
        expect(css).not.toContain("12 * 0.92rem");
        expect(css).toContain("@media print");
        expect(css).toContain("code-copy-pop");
        expect(css).toContain("code-fold-icon");
    });

    it("keeps stacked callouts and the wizard bar from colliding on a narrow screen", () => {
        expect(css).toContain(".linux-block-stack");
        expect(css).toContain("margin-block: 0.85rem");
        expect(css).toContain("flex-wrap: nowrap");
        expect(css).toContain("wizard-btn-next");
        expect(css).toContain("wizard-next-short");
        expect(css).toContain("linux-wizard-bar-inner");
        expect(css).toContain("@media (min-width: 768px)");
        expect(css).toContain("margin-inline-end: auto");
        expect(css).toContain("width: max-content");
        expect(css).toContain("max-width: max(22rem, max-content)");
        expect(css).toContain("flex: 1 1 auto");
        expect(css).toContain("margin-inline: 0.3em");
        expect(css).toContain("vertical-align: middle");
        expect(css).toContain("padding: 0.2em 0.35em 0.35em");
        expect(css).not.toContain("padding: 0.15em 0.35em 0.35em");
        expect(guide).toContain("linux-wizard-bar-inner");
        expect(blocks).toContain("linux-block-stack");
        expect(blocks).toContain("linux-callout");
        expect(guide).toContain("wizard-btn-next");
        const chrome = readFileSync(join(dir, "linux-chrome.tsx"), "utf8");
        expect(chrome).toContain("export function siteHref");
        expect(chrome).toContain("https://bannerlordcoop.com");
        const styles = readFileSync(join(dir, "guide-styles.ts"), "utf8");
        expect(styles).toContain("copied: 1500");
        const en = JSON.parse(readFileSync(join(process.cwd(), "src/app/lib/localization/dictionaries/en/linux.json"), "utf8")) as Record<string, string>;
        expect(en["ui.beforeYouStart"]).toBe("Before you start");
        expect(en["ui.virusTotalLabel"]).toMatch(/VirusTotal/);
    });

    it("keeps the oneshot log path complete in every locale helper", () => {
        const locales = ["en", "de", "es", "fr", "ja", "ko", "pt-BR", "pt-PT", "ru", "tr", "zh-CN"];
        for (const locale of locales) {
            const dict = JSON.parse(readFileSync(join(process.cwd(), `src/app/lib/localization/dictionaries/${locale}/linux.json`), "utf8")) as Record<string, string>;
            const keys = Object.keys(dict).filter((key) => key.startsWith("code.blockHelp.code-oneshot-"));
            expect(keys.length, locale).toBeGreaterThan(0);
            for (const key of keys) {
                expect(dict[key], `${locale} ${key}`).toContain("~/coop-setup.log");
            }
        }
    });
});

describe("inline code in prose", () => {
    const css = readFileSync(join(process.cwd(), "src/app/(linux)/linux/linux-guide.css"), "utf8");
    const blocks = readFileSync(join(process.cwd(), "src/app/(linux)/linux/static-blocks.tsx"), "utf8");

    it("keeps a tight, centred chip with even padding and neighbour gaps", () => {
        expect(css).toContain(".linux-guide code:not(.linux-code code)");
        expect(css).toContain("padding: 0.2em 0.35em 0.35em");
        expect(css).not.toContain("padding: 0.15em 0.35em 0.35em");
        expect(css).toContain("line-height: 1");
        expect(css).toContain("vertical-align: middle");
        expect(css).toContain("margin-inline: 0.3em");
        expect(css).toContain("overflow-wrap: anywhere");
        expect(css).toContain("font-size: 0.9em");
        expect(css).toContain("display: inline-block");
        expect(css).toContain("text-box: trim-both cap alphabetic");
        expect(blocks).not.toContain("bg-[#0d0e0b] font-mono text-[0.92em]");
    });
});

