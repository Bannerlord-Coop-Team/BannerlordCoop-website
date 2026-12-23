import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import { V2Activation } from "@/app/components/nightly/V2Activation";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import type { PageSearchParams } from "@/app/lib/nightly/query-flags";
import { INVALID_INSTALLER_CODE_MESSAGE } from "@/app/lib/nightly/v2-messages";
import { getNightlyV2Client } from "@/app/lib/nightly/v2-server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { normalizeUserCode, USER_CODE_PATTERN } from "../../../../../supabase/functions/_shared/nightly/formats";
import { approveInstaller, claimV2Seat, declineInstaller } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Approve installer", robots: { index: false, follow: false } };

/** `GET /nightly/v2/activate?code=`: sends signed-out visitors through sign-in, then asks the account to approve the code. */
export default async function V2ActivatePage({ searchParams }: { searchParams: Promise<PageSearchParams> }) {
    const userCode = normalizeUserCode(String((await searchParams).code));
    if (!USER_CODE_PATTERN.test(userCode)) {
        return <NightlyCard eyebrow="Nightly installer"><NightlyError message={INVALID_INSTALLER_CODE_MESSAGE} /></NightlyCard>;
    }
    if (await getNightlyV2Client() === null) redirect(getLoginRedirect("/nightly/v2/activate", { code: userCode }));
    return (
        <NightlyCard eyebrow="Nightly installer">
            <V2Activation userCode={userCode} approve={approveInstaller} claim={claimV2Seat} decline={declineInstaller} />
        </NightlyCard>
    );
}
