import type { TranslationParams } from "@/app/lib/localization/types";

/** Log file names keep the {date} and {time} fragments as literal text, not values to fill in. */
export const GUIDE_LITERAL_TOKENS: TranslationParams = { date: "{date}", time: "{time}" };

export type GuideTranslate = (key: string, params?: TranslationParams) => string;

/** Supplies the literal log-path tokens so a strict translator does not reject those messages. */
export function withGuideLiterals(t: GuideTranslate): GuideTranslate {
    return (key, params = {}) => t(key, { ...GUIDE_LITERAL_TOKENS, ...params });
}
