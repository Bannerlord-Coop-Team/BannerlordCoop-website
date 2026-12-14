import { AppError } from './errors';

/** Where settings are read from: process.env in production, a plain object in tests. */
export type EnvSource = Record<string, string | undefined>;

/**
 * The trimmed value of a required environment variable. Missing, blank or shorter than `minimumLength`
 * throws a 500 configuration_error, so a misconfigured deployment fails loudly instead of running with a default.
 */
export function requiredEnv(name: string, minimumLength = 1, env: EnvSource = process.env): string {
  const value = env[name]?.trim();
  if (!value || value.length < minimumLength) {
    throw new AppError(500, 'configuration_error', `${name} is not configured`);
  }
  return value;
}

/** The trimmed value of an environment variable, or `fallback` when it is unset or blank. */
export function optionalEnv(name: string, fallback = '', env: EnvSource = process.env): string {
  return env[name]?.trim() || fallback;
}

/**
 * An integer environment variable, or `fallback` when unset or empty. A non-integer or a value outside
 * `minimum`..`maximum` (inclusive) throws a 500 configuration_error rather than silently using the fallback.
 */
export function integerEnv(name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new AppError(500, 'configuration_error', `${name} is invalid`);
  }
  return value;
}
