import type { LucideIcon } from "lucide-react";
import Link from "next/link";

export type AdminViewTab<View extends string> = { view: View; label: string; icon: LucideIcon };

type AdminViewTabsProps<View extends string> = {
    baseHref: string;
    label: string;
    tabs: readonly AdminViewTab<View>[];
    active: View;
    isActive?: (view: View) => boolean;
};

/** Renders an admin page's views as `?view=` link tabs; the active one is gold and `aria-current="page"`. */
export function AdminViewTabs<View extends string>({ baseHref, label, tabs, active, isActive = (view) => view === active }: AdminViewTabsProps<View>) {
    return (
        <nav aria-label={label} className="mt-9 flex gap-2 overflow-x-auto border-b border-white/10 pb-3">
            {tabs.map(({ view, label: tabLabel, icon: Icon }) => (
                <Link
                    key={view}
                    href={`${baseHref}?view=${view}`}
                    aria-current={isActive(view) ? "page" : undefined}
                    className={`inline-flex min-h-10 shrink-0 items-center gap-2 border px-4 font-label text-[0.68rem] font-semibold uppercase tracking-[0.12em] ${isActive(view) ? "border-gold/40 bg-gold/10 text-gold" : "border-white/10 text-foreground-muted hover:border-white/25 hover:text-foreground"}`}
                >
                    <Icon aria-hidden="true" className="size-3.5" /> {tabLabel}
                </Link>
            ))}
        </nav>
    );
}
