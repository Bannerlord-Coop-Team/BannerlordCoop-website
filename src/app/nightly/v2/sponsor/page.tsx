import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { LinkMembershipHelp } from "@/app/components/nightly/NightlyNotes";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import { V2SponsorPortal } from "@/app/components/nightly/V2SponsorPortal";
import { loadV2PortalView, sponsorSignInPath } from "@/app/lib/nightly/v2-flows";
import { FUNDING_REQUIRED_MESSAGE } from "@/app/lib/nightly/v2-messages";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createV2SponsorCode, removeV2SponsoredSeat } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Share nightlies with friends", robots: { index: false, follow: false } };

/** Sponsor portal v2: behind website sign-in, the account's seats from `/v2/sponsor/portal`. */
export default async function V2SponsorPage() {
    const client = await getNightlyV2Client();
    if (client === null) redirect(sponsorSignInPath());
    const view = await loadV2PortalView(client);
    if (view.kind === "funding-required") {
        return (
            <NightlyCard eyebrow="Nightly access portal">
                <NightlyError message={FUNDING_REQUIRED_MESSAGE}>
                    <LinkMembershipHelp>Link your Patreon, Boosty or Afdian membership on your account page, then come back.</LinkMembershipHelp>
                </NightlyError>
            </NightlyCard>
        );
    }
    if (view.kind === "error") {
        return <NightlyCard eyebrow="Nightly access portal"><NightlyError message={view.message} /></NightlyCard>;
    }
    return (
        <NightlyCard eyebrow="Nightly access portal" wide>
            <V2SponsorPortal data={view.data} createCode={createV2SponsorCode} removeSeat={removeV2SponsoredSeat} />
        </NightlyCard>
    );
}
