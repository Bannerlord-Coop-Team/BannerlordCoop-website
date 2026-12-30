import { Footer } from "@/app/components/layout/Footer";
import { Navbar } from "@/app/components/layout/Navbar";
import { GameVersionNotice } from "@/app/components/servers/GameVersionNotice";
import { getOpenGraphLocale, getTranslations } from "@/app/lib/localization/server";
import type { Translator } from "@/app/lib/localization/types";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { guideKeys, guideLinks, guides } from "./guides";

const PAGE_PATH = "/guides";

/** Gives the guides page its own search title, description and canonical URL. */
export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getTranslations("guides");
    const title = t("metadata.title");
    const description = t("metadata.description");
    return {
        title,
        description,
        alternates: { canonical: PAGE_PATH },
        openGraph: { type: "website", locale: await getOpenGraphLocale(), url: PAGE_PATH, title, description },
    };
}

/** Builds the link nodes a guide step can place through its `{slot}` tokens. */
function linkSlots(t: Translator["t"]): Record<string, ReactNode> {
    const linkClassName = "font-semibold text-gold underline decoration-gold/40 underline-offset-4 transition-colors hover:decoration-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold";
    return Object.fromEntries(Object.entries(guideLinks).map(([slot, link]) => [slot, link.external
        ? (
            <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClassName}>
                {t(`links.${slot}`)}<span className="sr-only"> {t("links.newTab")}</span>
            </a>
        )
        : <Link href={link.href} prefetch={false} className={linkClassName}>{t(`links.${slot}`)}</Link>]));
}

/** Renders every dedicated server guide in the request locale, with a contents list for jumping between them. */
export default async function GuidesPage() {
    const { t, rich } = await getTranslations("guides");
    const { t: tServers } = await getTranslations("servers");
    const slots = linkSlots(t);
    return (
        <>
            <Navbar />
            <main className="min-h-svh bg-background">
                <section className="relative isolate overflow-hidden border-b border-white/10" aria-labelledby="guides-heading">
                    <div
                        aria-hidden="true"
                        className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_78%_32%,rgba(170,151,96,0.11),transparent_28%),radial-gradient(circle_at_18%_90%,rgba(143,29,35,0.1),transparent_30%)]"
                    />
                    <div className="site-container py-16 sm:py-20">
                        <p className="font-label text-xs font-semibold uppercase tracking-[0.24em] text-gold">{t("hero.eyebrow")}</p>
                        <h1 id="guides-heading" className="mt-4 max-w-4xl font-display text-5xl font-semibold leading-[0.95] text-foreground sm:text-6xl">
                            {t("hero.heading")}
                        </h1>
                        <p className="mt-6 max-w-2xl text-sm leading-7 text-foreground-muted sm:text-base">{t("hero.intro")}</p>
                        <GameVersionNotice t={tServers} />
                    </div>
                </section>

                <div className="site-container grid gap-10 py-12 sm:py-16 lg:grid-cols-12 lg:gap-12">
                    <nav aria-labelledby="guides-contents" className="lg:col-span-3">
                        <div className="border-l-2 border-gold bg-gold/[0.06] px-5 py-5 lg:sticky lg:top-24">
                            <p id="guides-contents" className="font-label text-xs font-semibold uppercase tracking-[0.2em] text-gold">
                                {t("toc.label")}
                            </p>
                            <ol className="mt-4 space-y-2">
                                {guides.map((guide) => (
                                    <li key={guide.id}>
                                        <a href={`#${guide.id}`} className="text-sm leading-6 text-foreground-muted transition-colors hover:text-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold">
                                            {t(guideKeys(guide).title)}
                                        </a>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </nav>

                    <div className="space-y-14 lg:col-span-9">
                        {guides.map((guide) => {
                            const keys = guideKeys(guide);
                            return (
                                <section key={guide.id} id={guide.id} aria-labelledby={`${guide.id}-heading`} className="scroll-mt-24 border-t border-white/10 pt-10 first:border-t-0 first:pt-0">
                                    <h2 id={`${guide.id}-heading`} className="font-display text-4xl font-semibold text-foreground">{t(keys.title)}</h2>
                                    <p className="mt-3 max-w-3xl text-sm leading-7 text-foreground-muted sm:text-base">{t(keys.summary)}</p>
                                    {keys.sections.map((section) => {
                                        const List = section.ordered ? "ol" : "ul";
                                        return (
                                            <div key={section.heading} className="mt-8 max-w-3xl">
                                                <h3 className="font-display text-2xl font-semibold text-foreground">{t(section.heading)}</h3>
                                                <List className={`mt-3 space-y-2 pl-6 text-sm leading-7 text-foreground-muted marker:text-gold sm:text-base ${section.ordered ? "list-decimal" : "list-disc"}`}>
                                                    {section.steps.map((step) => <li key={step} className="pl-1">{rich(step, slots)}</li>)}
                                                </List>
                                            </div>
                                        );
                                    })}
                                </section>
                            );
                        })}
                    </div>
                </div>
            </main>
            <Footer />
        </>
    );
}
