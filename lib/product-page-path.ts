/**
 * Public product pages already have their own sticky buy bar on small
 * screens. The site-wide "set up your shop" button must stay off those
 * routes so the two fixed bars never occupy the same strip.
 *
 * Arabic lives on `/shop/...`; English is rewritten from `/en/shop/...`
 * but the browser path can still include the `/en` prefix.
 */
export function isPublicProductPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split("?")[0] ?? "";
  return /^(?:\/en)?\/shop\/[^/]+\/product\/[^/]+\/?$/.test(path);
}
