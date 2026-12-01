import { GuideCodeFigures } from "./interactions/code-figures";
import { GuideCopy } from "./interactions/copy";
import { GuideStageFold } from "./interactions/stages";
import { GuideTerms } from "./interactions/terms";

/** Client behaviours for one guide page, each in its own module. */
export function GuideInteractions() {
    return (
        <>
            <GuideCodeFigures />
            <GuideCopy />
            <GuideTerms />
            <GuideStageFold />
        </>
    );
}
