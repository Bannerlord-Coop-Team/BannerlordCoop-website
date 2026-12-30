import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { GameVersionNotice } from "@/app/components/servers/GameVersionNotice";
import { getTranslations } from "@/app/lib/localization/server";
import { headingClass, ledeClass, primaryButtonClass, secondaryButtonClass } from "@/app/components/nightly/styles";
import {
    DISCORD_INVITE_URL,
    LINUX_INSTALLER_FILENAME,
    LINUX_INSTALLER_URL,
    WINDOWS_INSTALLER_URL,
} from "@/app/lib/nightly/links";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
    title: { absolute: "Nightly Access | Bannerlord Co-op" },
    description: "Install or update Bannerlord Co-op and its dedicated server. Nightly builds are for Staff, Testers, supporters and their sponsored friends.",
    alternates: { canonical: "/nightly" },
};

/** Explains nightly access and links the installers and the sponsor portal (the Worker's former landing page). */
export default async function NightlyAccessPage() {
    const { t } = await getTranslations("servers");
    return (
        <NightlyCard eyebrow="Staff, Supporter & Tester builds" wide>
            <h1 className={headingClass}>
                Test tomorrow&rsquo;s battles <span className="text-crimson">today.</span>
            </h1>
            <p className={ledeClass}>
                Install or update Bannerlord Co-op, its dedicated server, or both. Public builds are for everyone. Nightly builds
                are for Patreon, Boosty and Afdian supporters, Staff and Testers, plus their sponsored friends.
            </p>
            <GameVersionNotice t={t} />
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <a className={primaryButtonClass} href={WINDOWS_INSTALLER_URL}>
                    Download Windows installer <span aria-hidden="true">&darr;</span>
                </a>
                <a className={primaryButtonClass} href={LINUX_INSTALLER_URL} download={LINUX_INSTALLER_FILENAME}>
                    Download Linux installer <span aria-hidden="true">&darr;</span>
                </a>
                <Link className={secondaryButtonClass} href="/nightly/v2/sponsor" prefetch={false}>
                    Manage sponsored accounts
                </Link>
                <a
                    className="px-2 text-center font-label text-xs font-semibold uppercase tracking-[0.12em] text-foreground-muted underline underline-offset-4 hover:text-gold"
                    href={DISCORD_INVITE_URL}
                >
                    Join the Discord
                </a>
            </div>
        </NightlyCard>
    );
}
