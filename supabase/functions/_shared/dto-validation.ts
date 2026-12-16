// Generic structural checks shared by the closed DTO parsers on both the Edge and the website.

/** Whether a value is a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether an object has exactly the expected own keys, in any order. */
export function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
    return Object.keys(value).length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}

/** A JSON object, or throws naming what was expected. */
export function requireRecord(value: unknown, what: string): Record<string, unknown> {
    if (!isRecord(value)) throw new Error(`${what} is invalid`);
    return value;
}

/** An array of JSON objects, or throws naming what was expected. */
export function requireRecords(value: unknown, what: string): Record<string, unknown>[] {
    if (!Array.isArray(value)) throw new Error(`${what} is invalid`);
    return value.map((item) => requireRecord(item, what));
}

/** A non-empty string, or null. */
export function optionalText(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

/** A non-empty string, or throws naming what was expected. */
export function requireText(value: unknown, what: string): string {
    const result = optionalText(value);
    if (result === null) throw new Error(`${what} is invalid`);
    return result;
}

/** Null or a non-empty string, or throws naming what was expected. */
export function requireNullableText(value: unknown, what: string): string | null {
    return value === null ? null : requireText(value, what);
}

/** Null or a boolean, or throws naming what was expected. */
export function requireNullableBoolean(value: unknown, what: string): boolean | null {
    if (value === null || typeof value === "boolean") return value;
    throw new Error(`${what} is invalid`);
}
