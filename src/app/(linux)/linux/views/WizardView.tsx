"use client";

import { useLinuxText } from "../hooks/useLinuxText";
import { GuideSection } from "../Blocks";
import { goldButton, pageFrame, primaryButton } from "../guide-styles";
import { Icon } from "../icons";
import { sectionsById, TROUBLESHOOTING_SECTION, wizardNeighbors, type GuideRoute, type WizardStep } from "../guide-model";

/** One wizard step. Previous and Next are the only way to change steps. */
export function WizardView({
    step,
    nextLabel,
    onGo,
}: {
    step: WizardStep;
    nextLabel: string;
    onGo: (route: GuideRoute) => void;
}) {
    const { t } = useLinuxText();
    const section = sectionsById.get(step);
    const neighbors = wizardNeighbors(step);
    if (!section) throw new Error(`Missing wizard section: ${step}`);

    return (
        <section aria-labelledby="wizard-title">
            <div className={`${pageFrame} wizard-copy py-8 pb-28 sm:py-10`}>
                <GuideSection section={section} wizard alone />
            </div>
            <div className="linux-wizard-bar sticky bottom-0 z-20 flex flex-nowrap items-stretch justify-center px-3 py-3" role="navigation" aria-label={t("ui.stepByStep")}>
                <div className="linux-wizard-bar-inner">
                {neighbors.previous && (
                    <button type="button" className={`${goldButton} wizard-btn wizard-btn-prev`} aria-label={t("ui.previous")} title={t("ui.previous")} onClick={() => { const previous = wizardNeighbors(step).previous; if (previous) onGo(previous); }}>
                        <Icon name="chevron" className="wizard-btn-icon wizard-btn-icon-prev" />
                        <span className="wizard-btn-label">{t("ui.previous")}</span>
                    </button>
                )}
                <button type="button" className={`${goldButton} wizard-btn wizard-btn-help`} aria-label={t("ui.help")} title={t("ui.help")} onClick={() => onGo({ view: "manual", section: TROUBLESHOOTING_SECTION })}>
                    <Icon name="help" className="wizard-btn-icon" />
                    <span className="wizard-btn-label">{t("ui.help")}</span>
                </button>
                <button type="button" className={`${primaryButton} wizard-btn wizard-btn-next`} aria-label={nextLabel} title={nextLabel} onClick={() => onGo(neighbors.next)}>
                    <span className="wizard-btn-next-text">
                        <span className="wizard-next-full">{nextLabel}</span>
                        <span className="wizard-next-short">{neighbors.next.view === "wizard" ? t(sectionsById.get(neighbors.next.step)?.titleKey ?? "ui.finish") : t("ui.finish")}</span>
                    </span>
                </button>
                </div>
            </div>
        </section>
    );
}
