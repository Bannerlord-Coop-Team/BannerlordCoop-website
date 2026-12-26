"use client";

import { NightlyCard } from "@/app/components/nightly/NightlyCard";
import { NightlyError } from "@/app/components/nightly/NightlyStatus";
import { primaryButtonClass } from "@/app/components/nightly/styles";
import { GENERIC_ERROR_MESSAGE } from "@/app/lib/nightly/messages";

/** Replaces a v2 page whose render or server action threw, such as in an Auth outage; Next.js logs the error itself. */
export default function NightlyV2Error({ retry }: { retry: () => void }) {
    return (
        <NightlyCard eyebrow="Nightly access">
            <NightlyError message={GENERIC_ERROR_MESSAGE}>
                <div className="mt-6">
                    <button type="button" className={primaryButtonClass} onClick={() => retry()}>Try again</button>
                </div>
            </NightlyError>
        </NightlyCard>
    );
}
