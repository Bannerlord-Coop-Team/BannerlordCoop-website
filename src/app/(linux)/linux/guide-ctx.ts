import type { Translator } from "@/app/lib/localization/types";
import type { Distro } from "./guide-content";

/** Shared render values for one guide page. */
export type GuideCtx = { t: Translator["t"]; rich: Translator["rich"]; distro: Distro | null; alone: boolean; deferCode?: boolean };
