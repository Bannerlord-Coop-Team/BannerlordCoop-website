import { GuidePage, guideMetadata } from "../guide-page";

/** Completion screen metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "done" });
}

/** Completion screen. */
export default async function Page() {
    return <GuidePage route={{ view: "done" }} />;
}
