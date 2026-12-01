import { expect, it } from "vitest";
import type { Dictionary } from "@/app/lib/localization/types";
import de from "@/app/lib/localization/dictionaries/de/linux.json";
import en from "@/app/lib/localization/dictionaries/en/linux.json";
import es from "@/app/lib/localization/dictionaries/es/linux.json";
import fr from "@/app/lib/localization/dictionaries/fr/linux.json";
import ja from "@/app/lib/localization/dictionaries/ja/linux.json";
import ko from "@/app/lib/localization/dictionaries/ko/linux.json";
import ptBR from "@/app/lib/localization/dictionaries/pt-BR/linux.json";
import ptPT from "@/app/lib/localization/dictionaries/pt-PT/linux.json";
import ru from "@/app/lib/localization/dictionaries/ru/linux.json";
import tr from "@/app/lib/localization/dictionaries/tr/linux.json";
import zhCN from "@/app/lib/localization/dictionaries/zh-CN/linux.json";
import distros from "./content/distros.json";
import { renderLinuxGuideMarkdown } from "./render-markdown";
import { needsBoundarySpace } from "./inline-flow";
import { scriptText } from "./script-text";
import { sections, type Block } from "./guide-model";

const packs: Record<string, Dictionary> = {
    de: de as Dictionary,
    es: es as Dictionary,
    fr: fr as Dictionary,
    ja: ja as Dictionary,
    ko: ko as Dictionary,
    "pt-BR": ptBR as Dictionary,
    "pt-PT": ptPT as Dictionary,
    ru: ru as Dictionary,
    tr: tr as Dictionary,
    "zh-CN": zhCN as Dictionary,
};

const english = en as Dictionary;

function collectKeys(value: unknown, keys: Set<string>) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
        value.forEach((item) => collectKeys(item, keys));
        return;
    }
    for (const [name, child] of Object.entries(value)) {
        if ((name === "k" || name === "key" || name.endsWith("Key")) && typeof child === "string" && child) keys.add(child);
        else collectKeys(child, keys);
    }
}

function collectCodeIds(blocks: Block[], ids: Set<string>) {
    for (const block of blocks) {
        switch (block.type) {
            case "code":
                ids.add(block.id);
                break;
            case "callout":
            case "details":
                collectCodeIds(block.blocks, ids);
                break;
            case "tabs":
                block.tabs.forEach((tab) => collectCodeIds(tab.blocks, ids));
                break;
            case "columns":
                block.columns.forEach((column) => collectCodeIds(column.blocks, ids));
                break;
            case "flow":
                if (block.before) collectCodeIds(block.before, ids);
                block.steps.forEach((step) => {
                    if (step.blocks) collectCodeIds(step.blocks, ids);
                });
                if (block.check) collectCodeIds(block.check, ids);
                if (block.extra) collectCodeIds(block.extra, ids);
                break;
            case "sectionRefs":
                block.ids.forEach((id) => {
                    const section = sections.find((item) => item.id === id);
                    if (!section) throw new Error(`Missing folded section: ${id}`);
                    collectCodeIds(section.blocks, ids);
                });
                break;
            default:
                break;
        }
    }
}

it("keeps a distinct name for the catch-all distro in every locale", () => {
    for (const [locale, dictionary] of Object.entries(packs)) {
        expect(dictionary["distro.other.name"], locale).not.toBe(english["distro.other.name"]);
    }
});

it("resolves every content key and every copied script id", () => {
    const keys = new Set<string>();
    collectKeys(sections, keys);
    collectKeys(distros, keys);
    for (const key of keys) expect(english[key], key).toEqual(expect.any(String));
    const ids = new Set<string>();
    for (const section of sections) collectCodeIds(section.blocks, ids);
    for (const id of ids) expect(scriptText(id).length, id).toBeGreaterThan(0);
});

it("keeps Markdown export aligned with scriptText for each oneshot and the AI prompt", () => {
    const markdown = renderLinuxGuideMarkdown((key) => {
        const value = english[key];
        if (typeof value !== "string") throw new Error(`Missing translation: en.${key}`);
        return value;
    });
    const ids = new Set<string>();
    for (const section of sections) collectCodeIds(section.blocks, ids);
    for (const id of ids) {
        if (!id.startsWith("code-oneshot-") && id !== "ai-prompt-pre") continue;
        expect(markdown.includes(scriptText(id).trimEnd()), id).toBe(true);
    }
});

it("matches Steam command blocks to the chosen distro", () => {
    const byId = new Map<string, { distros?: string[] }>();
    const seen = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) { value.forEach(seen); return; }
        const node = value as { type?: string; id?: string; distros?: string[] };
        if (node.type === "code" && typeof node.id === "string") byId.set(node.id, node);
        Object.values(value).forEach(seen);
    };
    sections.forEach(seen);
    expect(byId.get("code-steam-debian")?.distros?.includes("ubuntu")).toBe(false);
    expect(byId.get("code-steam-ubuntu")?.distros).toEqual(["ubuntu", "mint"]);
    expect(byId.get("code-apt-60837352")?.distros).toBeUndefined();
});

it("inserts a boundary space only when two visible runs would otherwise join", () => {
    expect(needsBoundarySpace("$HOME", "/distrobox")).toBe(false);
    expect(needsBoundarySpace("$HOME", "/")).toBe(false);
    expect(needsBoundarySpace("UDP", "4200")).toBe(true);
});

it("does not leave raw markup in linux messages", () => {
    for (const value of Object.values(english)) {
        if (typeof value === "string") expect(value).not.toMatch(/<\/?[a-z]/);
    }
    const seen = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) {
            value.forEach(seen);
            return;
        }
        const node = value as { t?: string; v?: string };
        if (node.t === "code" && node.v) expect(node.v).not.toMatch(/<script/i);
        Object.values(value).forEach(seen);
    };
    sections.forEach(seen);
});
