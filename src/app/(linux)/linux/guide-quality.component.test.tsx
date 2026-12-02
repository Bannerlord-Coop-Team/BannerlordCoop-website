import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { highlight, htmlToText, tokensToHtml, tokensToText } from "./highlight";
import { scriptText } from "./script-text";
import manifest from "./content/scripts-manifest.json";
import { getTranslations } from "@/app/lib/localization/server";
vi.mock("@/app/components/layout/Footer", () => ({ Footer: () => null }));
import { renderStaticLinux } from "./static-guide";
import { sections } from "./guide-content";

/** Flushes Suspense so later stages and listings are in the markup the way the server sends them. */
async function renderLinuxMarkup(node: React.ReactElement): Promise<string> {
    const stream = await renderToReadableStream(node);
    await stream.allReady;
    return await new Response(stream).text();
}

describe("code highlighting", () => {
    it("keeps every scriptText id byte-identical after a highlight round trip", () => {
        for (const entry of manifest.scripts) {
            const source = scriptText(entry.id);
            const language = entry.file.split(".").pop() === "yml" ? "yaml"
                : entry.file.endsWith("Dockerfile") ? "dockerfile"
                : entry.file.endsWith(".json") ? "json"
                : entry.file.endsWith(".txt") ? "text"
                : "bash";
            const tokens = highlight(source, language);
            expect(tokensToText(tokens), entry.id).toBe(source);
            expect(htmlToText(tokensToHtml(tokens)), entry.id).toBe(source);
            for (let index = 1; index < tokens.length; index += 1) {
                expect(tokens[index].kind, entry.id).not.toBe(tokens[index - 1].kind);
            }
        }
        const demo = highlight("echo \"hi\" # note\n", "bash");
        expect(demo.some((token) => token.kind === "string")).toBe(true);
        expect(demo.some((token) => token.kind === "comment")).toBe(true);
        const prose = tokensToHtml(highlight("Paste this prompt.", "text"));
        expect(prose.startsWith("<span>")).toBe(true);
        expect(prose.includes('class=')).toBe(false);
        expect(htmlToText(prose)).toBe("Paste this prompt.");
    });
});

describe("code language helper text", () => {
    it("explains every code language in every locale, translated", async () => {
        const locales = ["en", "de", "es", "fr", "ja", "ko", "pt-BR", "pt-PT", "ru", "tr", "zh-CN"];
        const load = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), `src/app/lib/localization/dictionaries/${locale}/linux.json`), "utf8")) as Record<string, string>;
        const english = load("en");
        for (const name of ["Bash", "Dockerfile", "JSON", "Text", "YAML"]) {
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

describe("oneshot helper text", () => {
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

describe("code folding", () => {
    it("gives every figure a fold control whose aria-controls matches its pre and whose aria-expanded matches data-collapsed", async () => {
        const { t, rich } = await getTranslations("linux", "en");
        const markup = await renderLinuxMarkup(renderStaticLinux({
            route: { view: "manual" },
            locale: "en",
            t,
            rich,
            distroId: "ubuntu",
            title: t("ui.fullChecklist"),
            description: t("metadata.description"),
        }));
        const figures = [...markup.matchAll(/<figure\b[^>]*>[\s\S]*?<\/figure>/g)].map((match) => match[0]);
        expect(figures.length).toBeGreaterThan(1);
        for (const figure of figures) {
            const collapsed = /data-collapsed(?:="")?(?=[ >])/.test(figure);
            const pre = figure.match(/<pre id="([^"]+)"/);
            expect(pre, figure.slice(0, 120)).toBeTruthy();
            const buttonTag = [...figure.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes("code-fold"));
            expect(buttonTag, pre?.[1]).toBeTruthy();
            expect(buttonTag).toContain(`aria-controls="${pre?.[1]}"`);
            expect(buttonTag).toContain(`aria-expanded="${collapsed ? "false" : "true"}"`);
        }
    });
});

describe("glossary popover ids", () => {
    it("gives every term button and popover a unique id, even when the same term appears twice", async () => {
        const { t, rich } = await getTranslations("linux", "en");
        const pages = [
            renderStaticLinux({ route: { view: "manual" }, locale: "en", t, rich, distroId: "ubuntu", title: t("ui.fullChecklist"), description: t("metadata.description") }),
            renderStaticLinux({ route: { view: "wizard", step: "launch" }, locale: "en", t, rich, distroId: "ubuntu", title: "Launch", description: t("metadata.description") }),
        ];
        for (const page of pages) {
            const markup = await renderLinuxMarkup(page);
            const ids = [...markup.matchAll(/\sid="(linux-term[^"]*)"/g)].map((match) => match[1]);
            expect(ids.length, markup.slice(0, 80)).toBeGreaterThan(0);
            expect(new Set(ids).size, "duplicate " + ids.filter((id, index) => ids.indexOf(id) !== index).join(", ")).toBe(ids.length);
        }
    });
});
