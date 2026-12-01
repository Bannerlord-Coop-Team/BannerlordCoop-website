import { Footer } from "@/app/components/layout/Footer";
import { Navbar } from "@/app/components/layout/Navbar";
import { LocalizationProvider } from "@/app/lib/localization/client";
import { getLocale, getMessages, getTranslations } from "@/app/lib/localization/server";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { DISTRO_FAMILIES, readChosenDistro } from "./distro-choice";
import { HashRedirect } from "./hash-redirect";
import { isWizardStep, routePath, safeGuidePath, sectionsById, skipsDistro, type GuideRoute, type WizardFlow, wizardFlowFor } from "./guide-model";
import { linuxMetadata } from "./linux-metadata";
import { renderStaticLinux } from "./static-guide";

function titleKeyFor(route: GuideRoute): string {
    switch (route.view) {
        case "start":
            return "metadata.title";
        case "distro":
            return "nav.dTitle";
        case "done":
            return "ui.doneTitle";
        case "wizard":
            return sectionsById.get(route.step)?.titleKey ?? "metadata.title";
        case "manual":
            if (route.section === "faq") return "section.faq.title";
            if (route.section === "terminal") return "ui.oneScript";
            return "ui.fullChecklist";
    }
}

/** Metadata for one Linux guide route, using the site locale cookie. */
export async function guideMetadata(route: GuideRoute) {
    const locale = await getLocale();
    const { t } = await getTranslations("linux", locale);
    return linuxMetadata(routePath(route), t(titleKeyFor(route)), t("metadata.description"), locale);
}

/** Shared page shell: site chrome, locale, distro cookie, and the guide renderer. */
export async function GuidePage({ route, resume, flow }: { route: GuideRoute; resume?: string | null; flow?: string | null }) {
    if (route.view === "wizard" && !isWizardStep(route.step)) notFound();
    const locale = await getLocale();
    const distroId = readChosenDistro(await cookies());
    const activeFlow: WizardFlow | undefined = route.view === "wizard" ? wizardFlowFor(route.step, flow) : undefined;
    if (!distroId && !skipsDistro(route) && route.view !== "start" && route.view !== "distro") {
        const path = routePath(route);
        const target = activeFlow === "script" ? `${path}?flow=script` : path;
        redirect(`/linux/distro?resume=${encodeURIComponent(target)}`);
    }
    const { t } = await getTranslations("linux", locale);
    const title = t(titleKeyFor(route));
    const description = t("metadata.description");
    const messages = await getMessages(["linux"], locale);
    const body = await renderStaticLinux({
        route,
        locale,
        distroId,
        title,
        description,
        resume: safeGuidePath(resume ?? null),
        flow: activeFlow,
        family: distroId ? DISTRO_FAMILIES[distroId] ?? null : null,
    });
    return (
        <LocalizationProvider locale={locale} messages={messages}>
            <Navbar />
            <HashRedirect />
            {body}
            <Footer />
        </LocalizationProvider>
    );
}
