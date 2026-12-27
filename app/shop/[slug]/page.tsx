import { cache } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { SELLABLE_PRODUCT_WHERE } from "@/lib/sellable";
import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import ShareButton from "@/components/ShareButton";
import { getLocale, getTranslations } from "next-intl/server";
import { formatPrice } from "@/lib/formatPrice";
import { redirectLegacyShopPath } from "@/lib/shop-slug-redirect";
import { ProductDescription } from "@/components/ProductDescription";
import { productMetaDescription } from "@/lib/product-markdown";
import {
  MAX_QUERY_LENGTH,
  SORT_OPTIONS,
  matchesShopQuery,
  parseShopFilters,
  shopHref,
  sortShopProducts,
  type SearchParamValue,
  type SortOption,
} from "@/lib/shop-search-params";

const BASE_URL = "https://www.saiflow.io";

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  currency: string;
  images: string[];
  thumbnailUrl: string | null;
  createdAt: Date;
}

interface Shop {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo: string | null;
  coverImage: string | null;
  products: Product[];
}

// cache(): deduplicates the query between generateMetadata and the page render
const getShop = cache(async function getShop(slug: string): Promise<Shop | null> {
  const shop = await prisma.shop.findUnique({
    where: { slug },
    include: {
      products: {
        // The one storefront rule (lib/sellable).
        where: SELLABLE_PRODUCT_WHERE,
        orderBy: { createdAt: "desc" },
      },
    },
  });
  // Deactivated shops are not publicly viewable
  if (!shop || !shop.isActive) return null;
  return {
    ...shop,
    products: shop.products.map(p => ({
      ...p,
      price: Number(p.price),
    })),
  };
});

// Per-storefront social metadata: canonical + OG + Twitter card so shared
// shop links preview as the seller's store, not the generic homepage.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  await redirectLegacyShopPath(`/shop/${slug}`);
  const shop = await getShop(slug);
  if (!shop) return {};

  const url = `${BASE_URL}/shop/${slug}`;
  const title = `${shop.name} | Saiflow`;
  const description = productMetaDescription(
    shop.description,
    `${shop.name} — digital products on Saiflow`,
  );
  const image = shop.coverImage || shop.logo || `${BASE_URL}/og-image.png`;

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: "Saiflow",
      type: "website",
      images: [{ url: image }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export default async function PublicShopPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, SearchParamValue>>;
}) {
  const { slug } = await params;
  await redirectLegacyShopPath(`/shop/${slug}`);
  const shop = await getShop(slug);

  if (!shop) {
    notFound();
  }

  const locale = await getLocale();
  const t = await getTranslations();
  const filters = parseShopFilters(await searchParams);
  const visible = sortShopProducts(
    shop.products.filter((product) => matchesShopQuery(product, filters.q)),
    filters.sort,
  );
  const filtersActive = Boolean(filters.q || filters.sort !== "newest");
  const sortLabels: Record<SortOption, string> = {
    newest: t("products.newest"),
    "price-asc": t("products.priceLow"),
    "price-desc": t("products.priceHigh"),
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a]">
      {/* Cover, 1200×400 (3:1) as the edit page asks for. Decorative: the
          store's name follows as the heading. */}
      {shop.coverImage && (
        <div className="relative w-full aspect-[3/1] max-h-[400px] overflow-hidden bg-gray-900">
          <Image
            src={shop.coverImage}
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover"
          />
        </div>
      )}

      {/* Shop header */}
      <header className="bg-[#0a0a0a] border-b border-gray-800 py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-center text-center">
            {/* Shop avatar */}
            {shop.logo ? (
              <Image
                src={shop.logo}
                alt={t('storefront.productDetail.shopLogoAlt', { shopName: shop.name })}
                width={80}
                height={80}
                className="w-20 h-20 rounded-2xl shadow-lg object-cover"
              />
            ) : (
              <div className="w-20 h-20 rounded-2xl bg-teal-500 shadow-lg flex items-center justify-center text-3xl font-bold text-white">
                {shop.name.charAt(0)}
              </div>
            )}

            {/* Shop name */}
            <h1 className="text-3xl font-bold text-white mt-4"><bdi>{shop.name}</bdi></h1>

            {/* Description */}
            {shop.description && (
              <p dir="auto" className="text-gray-400 mt-2 max-w-2xl whitespace-pre-line [unicode-bidi:plaintext]">
                {shop.description}
              </p>
            )}

            {/* Stats */}
            <p className="text-sm text-gray-500 mt-3">
              {t('storefront.shopView.productsCount', { count: shop.products.length })}
            </p>

            {/* Permanent public link — share the storefront anywhere */}
            <div className="mt-4">
              <ShareButton title={shop.name} />
            </div>
          </div>
        </div>
      </header>

      {/* Products section */}
      <main className="bg-[#0a0a0a] py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold text-white">{t('storefront.shopView.productsHeading')}</h2>
            {shop.products.length > 0 && (
              <span className="text-sm text-gray-500">
                {t('storefront.shopView.showingProductsCount', { count: visible.length })}
              </span>
            )}
          </div>

          {shop.products.length > 0 && (
            <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <form method="get" action={`/shop/${shop.slug}`} role="search" className="w-full max-w-xl">
                {filters.sort !== "newest" && <input type="hidden" name="sort" value={filters.sort} />}
                <label htmlFor="shop-search" className="sr-only">
                  {t("storefront.shopView.searchLabel")}
                </label>
                <div className="flex items-center gap-2 rounded-full border border-gray-700 bg-[#111111] p-1.5 ps-4 transition-colors focus-within:border-teal-500 focus-within:ring-1 focus-within:ring-teal-500">
                  <input
                    id="shop-search"
                    type="search"
                    name="q"
                    defaultValue={filters.q ?? ""}
                    maxLength={MAX_QUERY_LENGTH}
                    placeholder={t("storefront.shopView.searchPlaceholder")}
                    className="min-w-0 flex-1 bg-transparent py-2 text-base text-white placeholder:text-gray-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-full bg-[#00FFB3] px-4 py-2 text-sm font-semibold text-[#0A1128] transition hover:bg-[#00E6A0]"
                  >
                    {t("storefront.shopView.searchButton")}
                  </button>
                </div>
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-gray-400">{t("storefront.shopView.sortLabel")}</span>
                {SORT_OPTIONS.map((option) => (
                  <Link
                    key={option}
                    href={shopHref(shop.slug, filters, { sort: option })}
                    aria-current={filters.sort === option ? "true" : undefined}
                    className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
                      filters.sort === option
                        ? "border-teal-400/60 bg-teal-500/15 text-teal-200"
                        : "border-gray-800 bg-[#111111] text-gray-300 hover:border-gray-600 hover:text-white"
                    }`}
                  >
                    {sortLabels[option]}
                  </Link>
                ))}
                {filtersActive && (
                  <Link href={`/shop/${shop.slug}`} className="px-1 text-sm font-medium text-teal-400 hover:text-teal-300">
                    {t("storefront.shopView.clearFilters")}
                  </Link>
                )}
              </div>
            </div>
          )}

          {visible.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {visible.map((product) => (
                <Link
                  key={product.id}
                  href={`/shop/${shop.slug}/product/${product.slug}`}
                  className="product-card group bg-[#111111] rounded-2xl shadow-sm hover:shadow-xl transition-all duration-300 border border-gray-800 hover:border-gray-700 hover:-translate-y-1 overflow-visible"
                >
                  {/* Product Image */}
                  <div className="relative w-full h-80 bg-gray-900 rounded-t-xl overflow-hidden flex items-center justify-center p-4">
                    <img
                      src={product.thumbnailUrl || (product.images && product.images.length > 0 ? product.images[0] : '/placeholder.png')}
                      alt={product.name}
                      className="max-w-full max-h-full object-contain"
                      style={{ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '100%' }}
                    />
                    <div className="absolute top-3 end-3 bg-gray-900/80 px-3 py-1 rounded-full">
                      <span className="text-emerald-400 font-bold"><bdi>{formatPrice(Number(product.price), product.currency, locale)}</bdi></span>
                    </div>
                  </div>

                  {/* Product Info */}
                  <div className="p-5">
                    <h3 className="font-semibold text-white text-lg line-clamp-2 group-hover:text-teal-400 transition-colors">
                      <bdi>{product.name}</bdi>
                    </h3>

                    {product.description && (
                      <div className="mt-2">
                        <ProductDescription text={product.description} variant="card" />
                      </div>
                    )}

                    <div className="mt-4 flex items-center justify-between">
                      <span className="text-sm font-bold text-teal-400">
                        <bdi>{formatPrice(Number(product.price), product.currency, locale)}</bdi>
                      </span>
                      <span className="inline-flex items-center gap-1 text-sm font-medium text-teal-400 group-hover:text-teal-300 transition-colors">
                        {t('products.viewProduct')}
                        <svg
                          className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0-4 4m4-4H3" />
                        </svg>
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="text-center py-16">
              <div className="w-16 h-16 bg-gray-800 rounded-full flex items-center justify-center mx-auto text-gray-500">
                <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                  />
                </svg>
              </div>
              <p className="text-gray-400 mt-4">
                {filters.q ? t("storefront.shopView.emptyFiltered") : t("storefront.shopView.emptyState")}
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
