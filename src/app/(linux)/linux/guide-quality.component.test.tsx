import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { highlight, tokensToText } from "./highlight";
import { scriptText } from "./script-text";
import snippets from "./content/snippets.json";
import manifest from "./content/scripts-manifest.json";
import { getTranslations } from "@/app/lib/localization/server";
import { renderStaticLinux } from "./static-guide";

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
        const published = manifest.scripts.filter((entry) => entry.file.endsWith(".sh")).map((entry) => entry.file);
        expect(files.sort()).toEqual([...published].sort());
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
    it("gives every code block an accessible expand and collapse control", async () => {
        const { t } = await getTranslations("linux", "en");
        const markup = renderToStaticMarkup(await renderStaticLinux({
            route: { view: "manual", section: "terminal" },
            locale: "en",
            distroId: "ubuntu",
            title: t("ui.oneScript"),
            description: t("metadata.description"),
        }));
        expect(markup).toContain("code-fold");
        expect(markup).toContain("aria-expanded");
        expect(markup).toContain("data-collapsed");
        expect(markup).toContain('class="code-fold-icon');
        expect(markup).toMatch(/aria-controls="code-oneshot-ubuntu"/);
    });
});
