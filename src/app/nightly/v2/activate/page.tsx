import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import { V2Activation } from "@/app/components/nightly/V2Activation";
import type { PageSearchParams } from "@/app/lib/nightly/query-flags";
import { activatePageView } from "@/app/lib/nightly/v2-flows";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { approveInstaller, claimV2Seat, declineInstaller } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Approve installer", robots: { index: false, follow: false } };

type V2ActivatePageProps = { searchParams: Promise<PageSearchParams> };

/** `GET /nightly/v2/activate?code=`: sends signed-out visitors through sign-in, then asks the account to approve the code. */
export default async function V2ActivatePage({ searchParams }: V2ActivatePageProps) {
    const client = await getNightlyV2Client();
    const view = activatePageView(await searchParams, client !== null);
    if (view.kind === "sign-in") redirect(view.location);
    if (view.kind === "invalid") {
        return <NightlyCard eyebrow="Nightly installer"><NightlyError message={view.message} /></NightlyCard>;
    }
    return (
        <NightlyCard eyebrow="Nightly installer">
            <V2Activation userCode={view.userCode} approve={approveInstaller} claim={claimV2Seat} decline={declineInstaller} />
        </NightlyCard>
    );
}
