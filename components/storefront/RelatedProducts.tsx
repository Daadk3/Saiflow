import Link from "next/link";
import { formatPrice } from "@/lib/formatPrice";

export interface RelatedProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  thumbnailUrl: string | null;
  images: string[];
}

export function RelatedProducts({
  shopSlug,
  products,
  locale,
  heading,
  viewLabel,
}: {
  shopSlug: string;
  products: RelatedProduct[];
  locale: string;
  heading: string;
  viewLabel: string;
}) {
  if (products.length === 0) return null;

  return (
    <section className="mt-16 border-t border-gray-800 pt-10" aria-labelledby="related-products">
      <h2 id="related-products" className="text-xl font-semibold text-white sm:text-2xl">
        {heading}
      </h2>
      <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((product) => {
          const image = product.thumbnailUrl || product.images[0] || null;
          return (
            <li key={product.id}>
              <Link
                href={`/shop/${shopSlug}/product/${product.slug}`}
                className="group flex h-full flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#111111] transition hover:border-gray-700"
              >
                <div className="flex h-36 items-center justify-center bg-gray-900 p-3">
                  {image ? (
                    <img src={image} alt={product.name} className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-xs text-gray-500">{product.name}</span>
                  )}
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="line-clamp-2 text-sm font-semibold text-white group-hover:text-teal-400">
                    <bdi>{product.name}</bdi>
                  </h3>
                  <p className="mt-2 text-sm font-bold text-teal-400">
                    <bdi>{formatPrice(product.price, product.currency, locale)}</bdi>
                  </p>
                  <span className="mt-auto pt-3 text-xs font-medium text-teal-400">{viewLabel}</span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
