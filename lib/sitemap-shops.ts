/**
 * Which storefront URLs belong in the public sitemap.
 *
 * An empty shop slug is interpolated as `/shop/`, which redirects to `/shop`
 * and 404s. The internal test store stays reachable, but it is not advertised
 * to crawlers.
 */

export const INTERNAL_TEST_STORE_SLUG = "saiflow-test-store";

export function isInternalTestStoreSlug(slug: string | null | undefined): boolean {
  return typeof slug === "string" && slug.trim() === INTERNAL_TEST_STORE_SLUG;
}

/** True when a shop slug can form a real `/shop/<slug>` URL that search engines should index. */
export function isSitemapShopSlug(slug: string | null | undefined): boolean {
  if (typeof slug !== "string") return false;
  const trimmed = slug.trim();
  if (!trimmed) return false;
  if (trimmed === INTERNAL_TEST_STORE_SLUG) return false;
  return true;
}

export function shopSitemapEntries(
  base: string,
  shops: { slug: string; products: { slug: string }[] }[],
): { url: string; changeFrequency: "weekly"; priority: number }[] {
  return shops.flatMap((shop) => {
    if (!isSitemapShopSlug(shop.slug)) return [];
    return [
      { url: `${base}/shop/${shop.slug}`, changeFrequency: "weekly" as const, priority: 0.8 },
      ...shop.products.flatMap((product) => {
        if (typeof product.slug !== "string" || !product.slug.trim()) return [];
        return [
          {
            url: `${base}/shop/${shop.slug}/product/${product.slug}`,
            changeFrequency: "weekly" as const,
            priority: 0.8,
          },
        ];
      }),
    ];
  });
}
