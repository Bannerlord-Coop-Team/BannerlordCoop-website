import { GuidePage, guideMetadata } from "./guide-page";

/** Opening menu metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "start" });
}

/** Opening menu. */
export default async function Page() {
    return <GuidePage route={{ view: "start" }} />;
}
