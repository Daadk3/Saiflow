/**
 * Product + Offer JSON-LD for a public product page.
 *
 * Every field comes from the product row the page already loaded. Ratings
 * are included only when the page already has a real public review count.
 * Nothing here invents a score, a review, or a seller name beyond the shop.
 */

import { SITE_URL } from "@/lib/site-url";
import { productPlainText } from "@/lib/product-markdown";

export interface ProductJsonLdInput {
  name: string;
  description: string | null;
  price: number;
  currency: string;
  image: string | null;
  shopName: string;
  shopSlug: string;
  productSlug: string;
  salesOpen: boolean;
  reviewCount?: number;
  reviewAverage?: number | null;
}

export function productPageUrl(shopSlug: string, productSlug: string): string {
  return `${SITE_URL}/shop/${shopSlug}/product/${productSlug}`;
}

export function buildProductJsonLd(input: ProductJsonLdInput): Record<string, unknown> {
  const url = productPageUrl(input.shopSlug, input.productSlug);
  const description = productPlainText(input.description) || input.name;
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    description,
    url,
    brand: {
      "@type": "Brand",
      name: input.shopName,
    },
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: input.currency,
      price: input.price.toFixed(2),
      availability: input.salesOpen ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      seller: {
        "@type": "Organization",
        name: input.shopName,
      },
    },
  };

  if (input.image) {
    data.image = input.image.startsWith("http") ? input.image : `${SITE_URL}${input.image.startsWith("/") ? "" : "/"}${input.image}`;
  }

  if (
    typeof input.reviewCount === "number" &&
    input.reviewCount > 0 &&
    typeof input.reviewAverage === "number"
  ) {
    data.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: input.reviewAverage,
      reviewCount: input.reviewCount,
    };
  }

  return data;
}

/** JSON for a script tag: `<` cannot break out of the element. */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
