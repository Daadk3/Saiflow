import { cache } from "react";
import type { Metadata } from "next";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { SELLABLE_PRODUCT_WHERE, SELLABLE_SHOP_WHERE } from "@/lib/sellable";
import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import BuyButton from "./BuyButton";
import ReportProduct from "./ReportProduct";
import ShareButton from "@/components/ShareButton";
import { getLocale, getTranslations } from "next-intl/server";
import { env } from "@/lib/env";
import { checkoutPath } from "@/lib/checkout/embedded";
import { ProductCoverImage } from "@/components/ProductCoverImage";
import { PRODUCT_COVER } from "@/lib/product-cover";
import { authOptions } from "@/app/api/auth/authOptions";
import { loadPublicReviews } from "@/lib/reviews/store";
import { isShopOwner } from "@/lib/reviews/owner";
import { ProductReviewSection, ReviewAverageLine } from "@/components/product-reviews/ProductReviewSection";
import { ProductPrice } from "@/components/storefront/ProductPrice";
import { ProductLandingSections } from "@/components/storefront/ProductLandingSections";
import { hasLandingContent, publicOffer, readLanding, type ProductLanding } from "@/lib/product-landing";
import { redirectLegacyShopPath } from "@/lib/shop-slug-redirect";
import { ProductDescription } from "@/components/ProductDescription";
import { RelatedProducts } from "@/components/storefront/RelatedProducts";
import { productMetaDescription } from "@/lib/product-markdown";
import { buildProductJsonLd, serializeJsonLd } from "@/lib/product-jsonld";

const BASE_URL = "https://www.saiflow.io";

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  compareAtPrice: number | null;
  landing: ProductLanding | null;
  currency: string;
  images: string[];
  thumbnailUrl: string | null;
  /** FILE or HOSTED_ACCESS. Public: it only changes the wording. The access details are never selected here. */
  deliveryType: "FILE" | "HOSTED_ACCESS";
  shop: {
    id: string;
    name: string;
    slug: string;
    logo: string | null;
  };
  /** False when the store exists but the founder has not turned sales on. */
  salesOpen: boolean;
}

const productSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  price: true,
  compareAtPrice: true,
  landing: true,
  currency: true,
  images: true,
  thumbnailUrl: true,
  deliveryType: true,
  shop: {
    select: {
      id: true,
      name: true,
      slug: true,
      logo: true,
    },
  },
} as const;

function presentProduct(
  product: {
    price: { toString(): string } | number;
    compareAtPrice: { toString(): string } | number | null;
    landing: unknown;
  },
  salesOpen: boolean,
): Product {
  return {
    ...(product as unknown as Product),
    price: Number(product.price),
    compareAtPrice: product.compareAtPrice == null ? null : Number(product.compareAtPrice),
    landing: readLanding(product.landing),
    salesOpen,
  };
}

// cache(): deduplicates the query between generateMetadata and the page render
const getProduct = cache(async function getProduct(shopSlug: string, productSlug: string): Promise<Product | null> {
  const product = await prisma.product.findFirst({
    where: {
      slug: productSlug,
      // The one storefront rule (lib/sellable): a product a buyer could not
      // buy is not shown at all; the caller turns null into notFound(). The
      // shop part keeps the rule's own condition and adds this page's slug.
      ...SELLABLE_PRODUCT_WHERE,
      shop: { ...SELLABLE_SHOP_WHERE, slug: shopSlug },
    },
    select: productSelect,
  });
  if (product) return presentProduct(product, true);

  // Sales off is the one storefront miss this page still renders. Every
  // other condition stays in force, so a pending, unsafe, inactive or
  // suspended-shop product is still a 404. Checkout keeps the full rule
  // and will not take payment for this row.
  const closed = await prisma.product.findFirst({
    where: {
      slug: productSlug,
      ...SELLABLE_PRODUCT_WHERE,
      shop: { isActive: true, salesEnabled: false, slug: shopSlug },
    },
    select: productSelect,
  });
  if (!closed) return null;
  return presentProduct(closed, false);
});

// Per-product social metadata: canonical URL + Open Graph + Twitter card so
// WhatsApp / LinkedIn / X previews show the product, not the generic homepage.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; productSlug: string }>;
}): Promise<Metadata> {
  const { slug, productSlug } = await params;
  await redirectLegacyShopPath(`/shop/${slug}/product/${productSlug}`);
  const product = await getProduct(slug, productSlug);
  if (!product) return {};

  const url = `${BASE_URL}/shop/${slug}/product/${productSlug}`;
  const title = `${product.name} — ${product.shop.name}`;
  const description = productMetaDescription(
    product.description,
    `${product.name} — ${product.shop.name} on Saiflow`,
  );
  const image = product.thumbnailUrl || `${BASE_URL}/og-image.png`;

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

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string; productSlug: string }>;
}) {
  const { slug, productSlug } = await params;
  await redirectLegacyShopPath(`/shop/${slug}/product/${productSlug}`);
  const product = await getProduct(slug, productSlug);

  if (!product) {
    notFound();
  }

  const locale = await getLocale();
  const t = await getTranslations();
  const preLaunchMode = env.PRE_LAUNCH_MODE;
  const [session, reviews, related] = await Promise.all([
    getServerSession(authOptions),
    loadPublicReviews(product.id),
    prisma.product.findMany({
      where: {
        ...SELLABLE_PRODUCT_WHERE,
        shop: { ...SELLABLE_SHOP_WHERE, slug: product.shop.slug },
        id: { not: product.id },
      },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        currency: true,
        thumbnailUrl: true,
        images: true,
      },
    }),
  ]);
  const canReport = await isShopOwner(session?.user?.email, product.shop.id);
  const offer = publicOffer(product.price, product.compareAtPrice);
  const saveLabel = offer?.percent != null ? t("storefront.productDetail.savePercent", { percent: offer.percent }) : null;
  const showLanding = hasLandingContent(product.landing);
  // Buying opens SaiFlow's own checkout page; the payment session starts there.
  const checkoutHref = checkoutPath(product.shop.slug, product.slug);
  const salesOpen = product.salesOpen;
  const purchase = salesOpen ? (
    <BuyButton checkoutHref={checkoutHref} sellable preLaunchMode={preLaunchMode} />
  ) : (
    <p
      role="status"
      className="w-full rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-4 text-center text-sm font-medium text-amber-100"
    >
      {t("storefront.productDetail.notAvailableForSale")}
    </p>
  );
  const purchaseBar = salesOpen ? (
    <BuyButton checkoutHref={checkoutHref} sellable preLaunchMode={preLaunchMode} compact />
  ) : (
    purchase
  );

  const jsonLd = serializeJsonLd(
    buildProductJsonLd({
      name: product.name,
      description: product.description,
      price: product.price,
      currency: product.currency,
      image: product.thumbnailUrl || product.images[0] || null,
      shopName: product.shop.name,
      shopSlug: product.shop.slug,
      productSlug: product.slug,
      salesOpen,
      reviewCount: reviews.count,
      reviewAverage: reviews.average,
    }),
  );

  return (
    <div className="min-h-screen bg-[#0a0a0a] pb-48 lg:pb-0">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      {/* Header */}
      <header className="border-b border-gray-800 bg-[#0a0a0a]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
          <Link
            href={`/shop/${product.shop.slug}`}
            className="inline-flex items-center gap-2 text-gray-500 hover:text-teal-600 transition-colors group"
          >
            <svg
              className="w-5 h-5 transition-transform group-hover:-translate-x-1 rtl:rotate-180 rtl:group-hover:translate-x-1"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0 7-7m-7 7h18" />
            </svg>
            <span className="text-sm font-medium text-gray-300">
              {t.rich("storefront.productDetail.backToStore", {
                shopName: product.shop.name,
                name: (chunks) => <bdi>{chunks}</bdi>,
              })}
            </span>
          </Link>

          <Link href={`/shop/${product.shop.slug}`} className="flex items-center gap-2">
            {product.shop.logo ? (
              <Image
                src={product.shop.logo}
                alt={t("storefront.productDetail.shopLogoAlt", { shopName: product.shop.name })}
                width={32}
                height={32}
                className="rounded-full"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-teal-500/20 text-teal-400 flex items-center justify-center font-semibold">
                {product.shop.name.charAt(0)}
              </div>
            )}
            <span className="text-white font-medium hidden sm:block"><bdi>{product.shop.name}</bdi></span>
          </Link>
        </div>
      </header>

      {/* Main content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-10 lg:gap-12">
          {/* Left column */}
          <div>
            {/* Preview */}
            <div className="overflow-hidden rounded-2xl bg-gray-800 shadow-lg">
              {product.thumbnailUrl ? (
                <ProductCoverImage src={product.thumbnailUrl} alt={product.name} priority />
              ) : product.images && product.images.length > 0 ? (
                <ProductCoverImage src={product.images[0]} alt={product.name} priority />
              ) : (
                <div
                  className="flex flex-col items-center justify-center text-gray-500"
                  style={{ aspectRatio: `${PRODUCT_COVER.width} / ${PRODUCT_COVER.height}` }}
                >
                  <svg className="w-16 h-16 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.5}
                      d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"
                    />
                  </svg>
                  <span className="text-sm font-medium">{t("storefront.productDetail.imagePlaceholder")}</span>
                </div>
              )}
            </div>

            {/* Title */}
            <h1 className="text-3xl sm:text-4xl font-bold text-white mt-8"><bdi>{product.name}</bdi></h1>

            {/* Creator info */}
            <div className="flex items-center gap-3 mt-4">
              {product.shop.logo ? (
                <Image
                  src={product.shop.logo}
                  alt={product.shop.name}
                  width={40}
                  height={40}
                  className="w-10 h-10 rounded-full object-cover"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-teal-500/20 text-teal-400 flex items-center justify-center font-semibold">
                  {product.shop.name.charAt(0)}
                </div>
              )}
              <div>
                <p className="font-medium text-white"><bdi>{product.shop.name}</bdi></p>
                <p className="text-sm text-gray-500">{t("storefront.productDetail.digitalCreator")}</p>
              </div>
            </div>

            {/* Description: seller markdown rendered as sanitized HTML. */}
            <div className="mt-8 max-w-none">
              <ProductDescription
                text={product.description}
                empty={t("storefront.productDetail.descriptionEmptyState")}
              />
            </div>

            {/* What's included */}
            <div className="mt-12 p-6 bg-[#111111] rounded-xl border border-gray-800">
              <h2 className="font-semibold text-white text-lg mb-4">{t("storefront.productDetail.whatsIncluded")}</h2>
              {/* Nothing can be bought yet, so the list describes what a
                  purchase WILL include, and says so. */}
              {preLaunchMode && (
                <p className="-mt-2 mb-4 text-xs text-gray-500">{t("storefront.productDetail.includedOncePaymentsOpen")}</p>
              )}
              {/* Hosted access (e.g. an AI agent): the buyer gets access to
                  something the seller hosts, not a file, and the page says so. */}
              {product.deliveryType === "HOSTED_ACCESS" ? (
                <ul className="space-y-3 text-sm text-gray-300">
                  {(["hostedIncludesAccess", "hostedIncludesHostedBySeller", "hostedIncludesNoDownload"] as const).map((key) => (
                    <li key={key} className="flex items-center gap-2">
                      <span className="text-teal-500">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                      </span>
                      {t(`hostedAccess.product.${key}`)}
                    </li>
                  ))}
                </ul>
              ) : (
              <ul className="space-y-3 text-sm text-gray-300">
                <li className="flex items-center gap-2">
                  <span className="text-teal-500">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                  {t("storefront.productDetail.includesInstantDownload")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-teal-500">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                  {t("storefront.productDetail.includesLifetimeAccess")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-teal-500">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                  {t("storefront.productDetail.includesFreeUpdates")}
                </li>
              </ul>
              )}
            </div>

            <ProductReviewSection summary={reviews} canReport={canReport} />
          </div>

          {/* Right column - purchase card */}
          <aside className="lg:ps-4">
            <div className="sticky top-24 bg-[#111111] border border-gray-800 rounded-2xl p-6 shadow-lg">
              <ProductPrice
                price={product.price}
                compareAtPrice={product.compareAtPrice}
                currency={product.currency}
                locale={locale}
                saveLabel={saveLabel}
              />

              <ReviewAverageLine summary={reviews} />

              {product.deliveryType === "HOSTED_ACCESS" && (
                <p className="mt-3 inline-flex items-center rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
                  {t("hostedAccess.product.badge")}
                </p>
              )}

              <div className="mt-6">{purchase}</div>

              <div className="mt-3 flex justify-center">
                <ShareButton title={product.name} />
              </div>

              {/* In pre-launch the button already says checkout is being
                  activated; saying it again here was the duplicate. Once
                  payments open, this is the reassurance line. */}
              {salesOpen && !preLaunchMode && (
                <p className="text-center text-sm text-gray-500 mt-4">
                  {t("storefront.productDetail.secureCheckout")}
                </p>
              )}

              {/* Shown once payments are open: in pre-launch no payment is
                  processed at all. This page only renders for a product whose
                  deliverable already passed the sellable rule, so the
                  legacy fileUrl column is not consulted here. */}
              {salesOpen && !preLaunchMode && (
                <div className="mt-4 flex items-center gap-2 text-xs text-gray-500 justify-center">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                  {t("storefront.productDetail.paymentsProcessedSecurely")}
                </div>
              )}
            </div>
          </aside>
        </div>

        <RelatedProducts
          shopSlug={product.shop.slug}
          products={related.map((item) => ({ ...item, price: Number(item.price) }))}
          locale={locale}
          heading={t("storefront.productDetail.relatedHeading")}
          viewLabel={t("products.viewProduct")}
        />

        {showLanding && (
          <ProductLandingSections
            landing={product.landing}
            labels={{
              audience: t("storefront.productDetail.audienceHeading"),
              benefits: t("storefront.productDetail.benefitsHeading"),
              included: t("storefront.productDetail.insideHeading"),
              faq: t("storefront.productDetail.faqHeading"),
              guarantee: t("storefront.productDetail.guaranteeHeading"),
            }}
          >
            {purchase}
          </ProductLandingSections>
        )}

        {/* Trust & Safety: public reporting — quiet link, human review, never auto-removal */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-24 lg:pb-8">
          <ReportProduct productId={product.id} />
        </div>
      </main>

      {/* Mobile sticky bar */}
      <div className="fixed bottom-0 start-0 end-0 z-40 bg-[#111111] border-t border-gray-800 p-4 lg:hidden flex items-center justify-between" data-product-buy-bar="">
        <div>
          <p className="text-xs text-gray-400">{t("storefront.productDetail.getThisProduct")}</p>
          <ProductPrice
            price={product.price}
            compareAtPrice={product.compareAtPrice}
            currency={product.currency}
            locale={locale}
            saveLabel={saveLabel}
            size="bar"
          />
        </div>
        <div className="flex-1 ps-4">{purchaseBar}</div>
      </div>
    </div>
  );
}
