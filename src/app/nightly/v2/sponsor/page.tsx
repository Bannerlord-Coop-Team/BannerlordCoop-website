import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import { LinkMembershipHelp } from "@/app/components/nightly/V2Activation";
import { V2SponsorPortal } from "@/app/components/nightly/V2SponsorPortal";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import { LINK_FUNDING_TEXT, nightlyV2ErrorMessage } from "@/app/lib/nightly/v2-messages";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createV2SponsorCode, removeV2SponsoredSeat } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Share nightlies with friends", robots: { index: false, follow: false } };

/** Sponsor portal v2: behind website sign-in, the account's seats and sponsor code. */
export default async function V2SponsorPage() {
    const client = await getNightlyV2Client();
    if (client === null) redirect(getLoginRedirect("/nightly/v2/sponsor", {}));
    const portal = await client.sponsorPortal();
    if (portal.ok) {
        return (
            <NightlyCard eyebrow="Nightly access portal" wide>
                <V2SponsorPortal data={portal.value} createCode={createV2SponsorCode} removeSeat={removeV2SponsoredSeat} />
            </NightlyCard>
        );
    }
    return (
        <NightlyCard eyebrow="Nightly access portal">
            <NightlyError message={nightlyV2ErrorMessage(portal.code)}>
                {portal.code === "funding_required" && <LinkMembershipHelp>{LINK_FUNDING_TEXT}, then come back.</LinkMembershipHelp>}
            </NightlyError>
        </NightlyCard>
    );
}
