import { GuidePage, guideMetadata } from "../guide-page";

type Props = { searchParams: Promise<{ resume?: string | string[] }> };

/** Distro picker metadata. */
export async function generateMetadata() {
    return guideMetadata({ view: "distro" });
}

/** Distro picker. A safe resume path returns the reader to the step they left. */
export default async function Page({ searchParams }: Props) {
    const params = await searchParams;
    const resume = Array.isArray(params.resume) ? params.resume[0] : params.resume;
    return <GuidePage route={{ view: "distro" }} resume={resume} />;
}
