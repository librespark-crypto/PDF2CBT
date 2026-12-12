/**
 * Returns the configured basePath (e.g. '/PDF2CBT' on GitHub Pages, '' locally)
 * and prefixes root-relative static asset paths when needed.
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';

export function withBasePath(path: string): string {
  if (!BASE_PATH) return path;
  if (path.startsWith(BASE_PATH + '/') || path === BASE_PATH) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${BASE_PATH}${normalized}`;
}
