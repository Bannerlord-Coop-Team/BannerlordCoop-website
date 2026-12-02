import { HashRedirect } from "./hash-redirect";
import { getLocale, getTranslations } from "@/app/lib/localization/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readChosenDistro } from "./distro-choice";
import { distroRedirectTarget, routePath, sectionsById, type GuideRoute, type WizardFlow, wizardFlowFor } from "./guide-model";
import { linuxMetadata } from "./linux-metadata";
import { renderStaticLinux } from "./static-guide";

/** Metadata title key for one Linux guide route. */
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

/** Shared page shell: locale, distro cookie, and the guide renderer. */
export async function GuidePage({ route, resume, flow }: { route: GuideRoute; resume?: string | null; flow?: string | null }) {
    const locale = await getLocale();
    const distroId = readChosenDistro(await cookies());
    const activeFlow: WizardFlow | undefined = route.view === "wizard" ? wizardFlowFor(route.step, flow) : undefined;
    const picker = distroRedirectTarget(route, distroId, flow);
    if (picker) redirect(picker);
    const { t, rich } = await getTranslations("linux", locale);
    const title = t(titleKeyFor(route));
    const description = t("metadata.description");
    const body = renderStaticLinux({
        route,
        locale,
        t,
        rich,
        distroId,
        title,
        description,
        resume,
        flow: activeFlow,
    });
    return (
        <>
            <HashRedirect />
            {body}
        </>
    );
}
