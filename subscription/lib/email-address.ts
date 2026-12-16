/**
 * Trims and lowercases an email; null when it is not a string, longer than 254 characters, or not
 * shaped like `local@domain.tld`. A loose shape check, not full RFC validation.
 */
export function normalizeSubscriberEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}
