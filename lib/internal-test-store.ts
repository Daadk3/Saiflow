import { isInternalTestStoreSlug } from "@/lib/sitemap-shops";

/** Robots metadata for the internal test store and its product pages. */
export function internalTestStoreRobots(slug: string | null | undefined) {
  if (!isInternalTestStoreSlug(slug)) return undefined;
  return { index: false, follow: false } as const;
}
