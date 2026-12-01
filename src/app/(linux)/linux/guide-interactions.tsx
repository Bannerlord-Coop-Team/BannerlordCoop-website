import { GuideCodeFigures } from "./interactions/code-figures";
import { GuideCopy } from "./interactions/copy";
import { GuideDistroContext } from "./interactions/distro-context";
import { GuideDistroScripts } from "./interactions/distro-scripts";
import { GuideReveal } from "./interactions/reveal";
import { GuideStageFold } from "./interactions/stages";
import { GuideTerms } from "./interactions/terms";

/** Client behaviours for one guide page, each in its own module. */
export function GuideInteractions({ distroId, family }: { distroId: string | null; family: string | null }) {
    return (
        <>
            <GuideDistroContext distroId={distroId} family={family} />
            <GuideReveal />
            <GuideCodeFigures />
            <GuideCopy />
            <GuideTerms />
            <GuideDistroScripts />
            <GuideStageFold />
        </>
    );
}
