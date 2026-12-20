// Read by the server page and the client tabs, so it stays free of client-only code.
const TABS = ["console", "backups", "campaigns", "config", "mods", "settings"] as const;
export type Tab = (typeof TABS)[number];

/** The tab a `?tab=` value names, or the console. */
export function parseTab(value: unknown): Tab {
    return TABS.find((tab) => tab === value) ?? "console";
}
