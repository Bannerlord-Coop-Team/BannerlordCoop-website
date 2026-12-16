/** The app is served at https://bannerlordcoop.com/subscription (next.config `basePath`). */
export const BASE_PATH = '/subscription';

/**
 * Prefixes a root-relative app path with the base path. Next.js adds it automatically for
 * next/link, router navigation and redirect(), but not for fetch(), plain anchors, form
 * actions, next/image `src`, `new URL(...)` redirects or cookie paths.
 */
export function withBasePath(path: string): string {
  if (!path.startsWith('/')) throw new Error(`Expected a root-relative path, got "${path}"`);
  return path === '/' ? BASE_PATH : `${BASE_PATH}${path}`;
}
