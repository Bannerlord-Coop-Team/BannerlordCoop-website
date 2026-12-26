import { advancedStartCatalog } from './advanced-start-catalog.ts';

type AdvancedStartOption = typeof advancedStartCatalog.options[number];
/** The character start choices a server offers, keyed by catalog option. */
export type AdvancedStart = {
  [Option in AdvancedStartOption as Option['key']]: Option['type'] extends 'integer' ? number : boolean;
};
export const advancedStartDefaults = Object.freeze(Object.fromEntries(
  advancedStartCatalog.options.map(({ key, default: value }) => [key, value]),
) as AdvancedStart);

/** The build that introduced every start option; a test asserts the pinned catalog shares one version. */
export const advancedStartAvailableSince = advancedStartCatalog.options[0].availableSince;
// Whether any start choice differs from its catalog default.
export function hasStartOverrides(starts: AdvancedStart): boolean {
  return advancedStartCatalog.options.some(({ key }) => starts[key] !== advancedStartDefaults[key]);
}

// Whether a value is one this start option accepts; parsing and the editor share this rule.
export function isValidStartValue(option: AdvancedStartOption, value: unknown): boolean {
  if (option.type !== 'integer') return typeof value === 'boolean';
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= option.min && value <= option.max;
}
