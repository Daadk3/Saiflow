/**
 * Reading a public store page's query string: search text and sort.
 * Repeated parameters use the first value. Unknown sort values become newest.
 */

export type SearchParamValue = string | string[] | undefined;

export const SORT_OPTIONS = ["newest", "price-asc", "price-desc"] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export const MAX_QUERY_LENGTH = 80;

export interface ShopFilters {
  sort: SortOption;
  q?: string;
}

export function firstParam(raw: SearchParamValue): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

export function parseQuery(raw: SearchParamValue): string | undefined {
  const q = firstParam(raw)?.trim().slice(0, MAX_QUERY_LENGTH);
  return q ? q : undefined;
}

export function parseSort(raw: SearchParamValue): SortOption {
  const value = firstParam(raw) ?? "";
  return (SORT_OPTIONS as readonly string[]).includes(value) ? (value as SortOption) : "newest";
}

export function parseShopFilters(params: Record<string, SearchParamValue>): ShopFilters {
  return {
    sort: parseSort(params.sort),
    q: parseQuery(params.q),
  };
}

export function shopHref(slug: string, filters: ShopFilters, overrides: Partial<ShopFilters> = {}): string {
  const next = { ...filters, ...overrides };
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.sort !== "newest") params.set("sort", next.sort);
  const query = params.toString();
  return query ? `/shop/${slug}?${query}` : `/shop/${slug}`;
}

export function matchesShopQuery(
  product: { name: string; description: string | null },
  q: string | undefined,
): boolean {
  if (!q) return true;
  const needle = q.toLocaleLowerCase();
  if (product.name.toLocaleLowerCase().includes(needle)) return true;
  return (product.description ?? "").toLocaleLowerCase().includes(needle);
}

export function sortShopProducts<T extends { price: number; createdAt: Date | string }>(
  products: T[],
  sort: SortOption,
): T[] {
  const copy = [...products];
  if (sort === "price-asc") {
    copy.sort((a, b) => a.price - b.price);
  } else if (sort === "price-desc") {
    copy.sort((a, b) => b.price - a.price);
  } else {
    copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return copy;
}
