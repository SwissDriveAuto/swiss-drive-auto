/** Ids that are safe as a file name and in a URL: lower-case letters, digits and single dashes, 1–64 characters, starting with a letter or digit. Browser-safe. */
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const isSlug = (s: string): boolean => SLUG_RE.test(s) && !s.includes('--');
