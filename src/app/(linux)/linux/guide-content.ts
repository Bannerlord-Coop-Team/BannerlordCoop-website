import sectionData from "./content/sections.json";

/** Section ids the shell and the hash router share with the content file. */
export const FAQ_SECTION = "faq";
export const ONESHOT_SECTION = "terminal";
export const AI_FAQ_ID = "faq-ai-assistant";
export const TROUBLESHOOTING_SECTION = "troubleshooting";

export type RichSlot =
    | { t: "code"; v?: string; k?: string }
    | { t: "term"; termKey: string; defKey: string; labelKey?: string }
    | { t: "a"; href: string; key: string; slots?: Record<string, RichSlot> }
    | { t: "strong" | "em"; key: string; slots?: Record<string, RichSlot> };

/** One complete grammatical message, with named slots for terms, code, and links. */
export type RichText = { id?: string; key: string; slots?: Record<string, RichSlot> };

export type Block =
    | { type: "p"; id?: string; c: RichText; role?: string }
    | { type: "h3"; id?: string; c: RichText }
    | { type: "ul" | "ol"; id?: string; className?: string; items: RichText[] }
    | { type: "callout"; kind: "warn" | "info" | "ok"; titleKey: string; id?: string; blocks: Block[] }
    | { type: "tabs"; id?: string; name: string; labelKey: string; layout?: "stack"; tabs: GuideTab[] }
    | { type: "code"; id: string; title: RichText; langKey: string; lang?: string; oneshot?: boolean; bare?: boolean; optional?: boolean; distros?: string[]; download?: { href: string; filename: string; labelKey: string; titleKey: string } }
    | { type: "details"; id?: string; className?: string; summary: RichText; blocks: Block[] }
    | { type: "sectionRefs"; ids: string[]; summary: RichText; when?: "alone" }
    | { type: "table"; id?: string; headerKeys: string[]; rows: { id?: string; cells: RichText[] }[] }
    | { type: "dl"; id?: string; items: { id?: string; dt: RichText; dd: RichText }[] }
    | { type: "field"; id?: string; label: RichText; placeholder?: string }
    | { type: "columns"; id?: string; columns: { id?: string; blocks: Block[] }[] }
    | { type: "flow"; id?: string; lead?: RichText; before?: Block[]; steps: { id?: string; action: RichText; blocks?: Block[]; note?: RichText }[]; check?: Block[]; recover?: boolean | "script"; extra?: Block[] };

export type GuideTab = { id?: string; labelKey: string; script?: string; scripts?: string[]; families?: string[]; blocks: Block[] };

export type Section = { id: string; kickerKey: string; titleKey: string; subKey: string; blocks: Block[] };

export type Distro = {
    id: string;
    family: string;
    color: string;
    glyph: string;
    art: boolean;
    nameKey: string;
    blurbKey: string;
    svg: string;
};

export const sections = (sectionData as { sections: Section[] }).sections;
export const sectionsById = new Map(sections.map((section) => [section.id, section]));

/** Checklist stages follow the manual task order, with the one-script page after the overview. */
export const CHECKLIST_IDS = ["overview", "terminal", "deps", "steam", "download", "launch", "configure", "firewall", "service", "client", "backups", "troubleshooting", "faq", "linux-notes", "agents"] as const;
export const checklistSections = CHECKLIST_IDS.map((id) => {
    const section = sectionsById.get(id);
    if (!section) throw new Error(`Missing checklist section: ${id}`);
    return section;
});
export const sectionIds = new Set(sections.map((section) => section.id));

/** In-page id for a checklist or help section. */
export function sectionAnchor(id: string): string {
    return `sec-${id}`;
}
