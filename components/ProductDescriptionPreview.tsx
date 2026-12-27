"use client";

import { ProductDescription } from "@/components/ProductDescription";

/**
 * Live preview of the formatted description, shown under the editor so the
 * store owner sees the same rendering a buyer will get.
 */
export function ProductDescriptionPreview({
  text,
  heading,
  empty,
  hint,
}: {
  text: string;
  heading: string;
  empty: string;
  hint: string;
}) {
  return (
    <div className="mt-3 rounded-xl border border-gray-800 bg-[#0a0a0a] p-4">
      <p className="text-xs font-medium text-gray-400">{heading}</p>
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
      <div className="mt-3">
        <ProductDescription text={text} empty={empty} variant="preview" />
      </div>
    </div>
  );
}
