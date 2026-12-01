import { GuidePage, guideMetadata } from "../guide-page";

/** Full checklist metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "manual" });
}

/** Full checklist page. */
export default async function Page() {
    return <GuidePage route={{ view: "manual" }} />;
}
