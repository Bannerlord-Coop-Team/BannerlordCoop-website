import { notFound } from "next/navigation";
import { GuidePage, guideMetadata } from "../../guide-page";
import { isWizardStep } from "../../guide-model";

type Props = { params: Promise<{ step: string }>; searchParams: Promise<{ flow?: string | string[] }> };

/** One setup-step metadata. */
export async function generateMetadata({ params }: Props) {
    const { step } = await params;
    if (!isWizardStep(step)) notFound();
    return guideMetadata({ view: "wizard", step });
}

/** One setup step. A missing distro is sent to the picker. */
export default async function Page({ params, searchParams }: Props) {
    const { step } = await params;
    if (!isWizardStep(step)) notFound();
    const query = await searchParams;
    const flow = Array.isArray(query.flow) ? query.flow[0] : query.flow;
    return <GuidePage route={{ view: "wizard", step }} flow={flow} />;
}
