import type { Access } from "../nightly/eligibility.ts";
import type { RandomBytes } from "../nightly/tokens.ts";

export type V2Context = Access & { random: RandomBytes };
