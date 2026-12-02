import { GuidePage, guideMetadata } from "../guide-page";

/** FAQ metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "manual", section: "faq" });
}

/** FAQ page. */
export default async function Page() {
    return <GuidePage route={{ view: "manual", section: "faq" }} />;
}
