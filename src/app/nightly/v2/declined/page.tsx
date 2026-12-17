import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { LinkMembershipHelp } from "@/app/components/nightly/NightlyNotes";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Installer stopped", robots: { index: false, follow: false } };

/** Confirms the installer was declined for an account without a membership or sponsor, and says what to link. */
export default function V2DeclinedPage() {
    return (
        <NightlyCard eyebrow="Nightly installer">
            <NightlyError message="The installer will stop: this account has no linked membership or sponsor.">
                <LinkMembershipHelp>
                    Link your Patreon, Boosty or Afdian membership on your account page, then run the installer again.
                </LinkMembershipHelp>
            </NightlyError>
        </NightlyCard>
    );
}
