import { GuidePage, guideMetadata } from "../guide-page";

/** One-script metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "manual", section: "terminal" });
}

/** One-script page. */
export default async function Page() {
    return <GuidePage route={{ view: "manual", section: "terminal" }} />;
}
