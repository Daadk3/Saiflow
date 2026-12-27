import { renderProductMarkdown } from "@/lib/product-markdown";

/**
 * Formatted, sanitized product description. Seller markdown such as
 * `**عنوان**` becomes bold text; raw HTML is shown as characters, never
 * executed. Direction follows the first strong letter of each block so
 * Arabic and English can share a listing.
 */
export function ProductDescription({
  text,
  empty,
  variant = "page",
}: {
  text: string | null | undefined;
  empty?: string;
  variant?: "page" | "card" | "preview";
}) {
  const source = text?.trim() ?? "";
  if (!source) {
    if (!empty) return null;
    return (
      <p dir="auto" className="whitespace-pre-wrap text-start [unicode-bidi:plaintext]">
        {empty}
      </p>
    );
  }

  const html = renderProductMarkdown(source);
  const variantClass =
    variant === "card"
      ? "product-description product-description-card line-clamp-2 text-sm leading-relaxed text-gray-400"
      : variant === "preview"
        ? "product-description product-description-preview text-sm leading-relaxed text-gray-300"
        : "product-description product-description-page text-gray-300 leading-relaxed";

  return (
    <div
      dir="auto"
      className={`${variantClass} text-start [unicode-bidi:plaintext]`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
