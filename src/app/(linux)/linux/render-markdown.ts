import { sections, type Block, type Inline, type Section } from "./guide-model";
import { withGuideLiterals, type GuideTranslate } from "./guide-literals";
import { scriptText } from "./script-text";

type Translate = GuideTranslate;

/** Flattens inline nodes, including glossary labels, into markdown text. */
function inline(nodes: Inline[], t: Translate): string {
    return nodes.map((node) => {
        switch (node.t) {
            case "text":
                return t(node.k);
            case "br":
                return "\n";
            case "code":
                return `\`${node.k ? t(node.k) : node.v ?? ""}\``;
            case "strong":
                return `**${inline(node.c, t)}**`;
            case "em":
                return `*${inline(node.c, t)}*`;
            case "a":
                return `[${inline(node.c, t)}](${node.href})`;
            case "term":
                return t(node.labelKey ?? node.termKey);
            default: {
                const unreachable: never = node;
                throw new Error(`Unknown inline: ${JSON.stringify(unreachable)}`);
            }
        }
    }).join("");
}

/** Renders one content block, embedding scripts byte for byte. */
function block(value: Block, alone: boolean, t: Translate): string[] {
    switch (value.type) {
        case "p":
            return [inline(value.c, t), ""];
        case "h3":
            return [`### ${inline(value.c, t)}`, ""];
        case "ul":
            return [...value.items.map((item) => `- ${inline(item, t)}`), ""];
        case "ol":
            return [...value.items.map((item, index) => `${index + 1}. ${inline(item, t)}`), ""];
        case "callout":
            return [`**${t(value.titleKey)}**`, "", ...value.blocks.flatMap((child) => block(child, alone, t))];
        case "tabs": {
            const heads = value.layout === "stack"
                ? value.tabs.flatMap((tab, index) => [
                    ...(index === 0 ? [`### ${t("ui.recommended")}`, ""] : index === 1 ? [`### ${t("ui.alternatives")}`, ""] : []),
                    `#### ${t(tab.labelKey)}`,
                    "",
                    ...tab.blocks.flatMap((child) => block(child, alone, t)),
                ])
                : value.tabs.flatMap((tab) => [`#### ${t(tab.labelKey)}`, "", ...tab.blocks.flatMap((child) => block(child, alone, t))]);
            return heads;
        }
        case "code":
            return [`**${inline(value.title, t)}**`, "", "```", scriptText(value.id).replace(/\n$/, ""), "```", ""];
        case "details":
            return [`### ${inline(value.summary, t)}`, "", ...value.blocks.flatMap((child) => block(child, alone, t))];
        case "sectionRefs":
            if (value.when === "alone" && !alone) return [];
            return value.ids.flatMap((id) => {
                const section = sections.find((item) => item.id === id);
                if (!section) throw new Error(`Missing folded section: ${id}`);
                return sectionBlocks(section, false, t);
            });
        case "table":
            return ["", ...value.rows.map((row) => row.cells.map((cell) => inline(cell, t)).join(" | ")), ""];
        case "dl":
            return value.items.flatMap((item) => [`- ${inline(item.dt, t)}: ${inline(item.dd, t)}`, ""]);
        case "field":
            return [inline(value.label, t), ""];
        case "columns":
            return value.columns.flatMap((column) => column.blocks.flatMap((child) => block(child, alone, t)));
        case "flow":
            return [
                ...(value.lead ? [inline(value.lead, t), ""] : []),
                ...(value.before ? [t("ui.beforeYouStart"), "", ...value.before.flatMap((child) => block(child, alone, t))] : []),
                ...value.steps.flatMap((step, index) => [
                    `${index + 1}. ${inline(step.action, t)}`,
                    "",
                    ...(step.blocks ? step.blocks.flatMap((child) => block(child, alone, t)) : []),
                    ...(step.note ? [inline(step.note, t), ""] : []),
                ]),
                ...(value.check ? [t("notes.checkItWorked"), "", ...value.check.flatMap((child) => block(child, alone, t))] : []),
                ...(value.recover ? [t("notes.ifItStops"), "", value.recover === "script" ? t("notes.ifItStopsBody") : t("notes.ifCommandStops"), ""] : []),
                ...(value.extra ? value.extra.flatMap((child) => block(child, alone, t)) : []),
            ];
        default: {
            const unreachable: never = value;
            throw new Error(`Unknown block: ${JSON.stringify(unreachable)}`);
        }
    }
}

/** Renders one section's heading and body. */
function sectionBlocks(section: Section, alone: boolean, t: Translate): string[] {
    const lines = [`## ${t(section.titleKey)}`, "", ...section.blocks.flatMap((child) => block(child, alone, t))];
    return lines;
}

/** Builds the downloadable English reference from the same sections and scripts as the page. */
export function renderLinuxGuideMarkdown(t: Translate): string {
    const text = withGuideLiterals(t);
    const lines = [`# ${text("metadata.title")}`, "", text("metadata.description"), ""];
    for (const section of sections) lines.push(...sectionBlocks(section, true, text));
    return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
