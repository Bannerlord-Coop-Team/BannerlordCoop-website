import type { Translator } from "@/app/lib/localization/types";

// Turn off once hosted servers move to 1.5.8. The directory and owner summaries only report the mod version.
export const showGameVersionNotice = true;

/** The same join instructions for players and server owners, independent of account or server notices. */
export function GameVersionNotice({ t }: { t: Translator["t"] }) {
    if (!showGameVersionNotice) return null;
    return (
        <aside aria-labelledby="game-version-heading" className="mt-5 rounded-md border border-gold/30 bg-gold/[0.06] px-4 py-3 text-sm leading-6 text-foreground [overflow-wrap:anywhere]">
            <p id="game-version-heading" className="text-base font-semibold text-gold">{t("gameVersion.heading")}</p>
            <p className="mt-1">{t("gameVersion.reason")}</p>
            <ol className="my-2 list-decimal pl-5 marker:text-gold">
                <li>{t("gameVersion.properties")}</li>
                <li>{t("gameVersion.branch")}</li>
                <li>{t("gameVersion.downloads")}</li>
            </ol>
            <p>{t("gameVersion.otherStores")} {t("gameVersion.campaign")}</p>
        </aside>
    );
}
