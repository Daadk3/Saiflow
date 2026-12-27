/**
 * Product descriptions: markdown rendering, sanitizing, and meta text.
 * No database. The storefront, cards, editor preview and meta tags all
 * go through these helpers.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  productMetaDescription,
  productPlainText,
  renderProductMarkdown,
  safeHref,
} from "@/lib/product-markdown";
import { buildProductJsonLd, serializeJsonLd } from "@/lib/product-jsonld";
import {
  matchesShopQuery,
  parseShopFilters,
  shopHref,
  sortShopProducts,
} from "@/lib/shop-search-params";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("markdown renders as formatted text", () => {
  test("bold markers become strong, not literal asterisks", () => {
    const html = renderProductMarkdown("**ما هو المنتج؟** حزمة ملفات");
    assert.match(html, /<strong>ما هو المنتج؟<\/strong>/);
    assert.ok(!html.includes("**"));
  });

  test("English bold and italic work the same way", () => {
    const html = renderProductMarkdown("A **planner** with *weekly* pages");
    assert.match(html, /<strong>planner<\/strong>/);
    assert.match(html, /<em>weekly<\/em>/);
  });

  test("headings and lists become real elements", () => {
    const html = renderProductMarkdown("# العنوان\n\n- بند أول\n- بند ثان\n\n1. خطوة");
    assert.match(html, /<h2 dir="auto">العنوان<\/h2>/);
    assert.ok(!html.includes("<h1"));
    assert.match(html, /<ul>/);
    assert.match(html, /<li dir="auto">بند أول<\/li>/);
    assert.match(html, /<ol>/);
  });

  test("plain descriptions without markdown still render as paragraphs", () => {
    const html = renderProductMarkdown("ملف PDF من 12 صفحة");
    assert.equal(html, '<p dir="auto">ملف PDF من 12 صفحة</p>');
  });
});

describe("raw HTML and unsafe links never reach the page", () => {
  test("script tags and event handlers are escaped", () => {
    const html = renderProductMarkdown('<script>alert(1)</script>\n<img src=x onerror=alert(1)>');
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<img"));
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  test("javascript: links keep the label and drop the href", () => {
    const html = renderProductMarkdown("[اضغط](javascript:alert(1))");
    assert.ok(!html.includes("javascript:"));
    assert.ok(!html.includes("<a "));
    assert.match(html, /اضغط/);
  });

  test("https links are kept", () => {
    assert.equal(safeHref("https://www.saiflow.io/support"), "https://www.saiflow.io/support");
    const html = renderProductMarkdown("[الدعم](https://www.saiflow.io/support)");
    assert.match(html, /href="https:\/\/www.saiflow.io\/support"/);
  });
});

describe("generated HTML is not rewritten by later formatting", () => {
  test("underscores and asterisks inside a link href stay intact", () => {
    const html = renderProductMarkdown("[الملف](https://example.com/my_file_name)");
    assert.match(html, /href="https:\/\/example.com\/my_file_name"/);
    assert.ok(!html.includes("<em>"));
    const starred = renderProductMarkdown("[نجمة](https://example.com/foo*bar*baz)");
    assert.match(starred, /href="https:\/\/example.com\/foo\*bar\*baz"/);
    assert.ok(!starred.includes("<em>"));
  });

  test("code spans keep underscores and asterisks", () => {
    const html = renderProductMarkdown("افتح `start_here_guide.pdf` ثم `*raw*`");
    assert.match(html, /<code>start_here_guide.pdf<\/code>/);
    assert.match(html, /<code>\*raw\*<\/code>/);
    assert.ok(!html.includes("<em>"));
  });
});

describe("underscore emphasis only at word boundaries", () => {
  test("snake_case words and file names keep their underscores", () => {
    const html = renderProductMarkdown("حمل start_here_guide.pdf من المجلد");
    assert.match(html, /start_here_guide\.pdf/);
    assert.ok(!html.includes("<em>"));
    assert.equal(productPlainText("حمل start_here_guide.pdf من المجلد"), "حمل start_here_guide.pdf من المجلد");
  });

  test("underscore italic still works around a word", () => {
    const html = renderProductMarkdown("هذا _مهم_ جدا");
    assert.match(html, /<em>مهم<\/em>/);
    assert.equal(productPlainText("هذا _مهم_ جدا"), "هذا مهم جدا");
  });
});

describe("description headings sit below the product title", () => {
  test("# ## ### become h2 h3 h4", () => {
    const html = renderProductMarkdown("# أول\n## ثان\n### ثالث");
    assert.match(html, /<h2 dir="auto">أول<\/h2>/);
    assert.match(html, /<h3 dir="auto">ثان<\/h3>/);
    assert.match(html, /<h4 dir="auto">ثالث<\/h4>/);
    assert.ok(!html.includes("<h1"));
  });
});

describe("meta descriptions never contain markdown or cut-off markup", () => {
  test("plain text strips markers", () => {
    const plain = productPlainText("**ما هو المنتج؟** حزمة ZIP\n- دليل PDF");
    assert.equal(plain, "ما هو المنتج؟ حزمة ZIP دليل PDF");
    assert.ok(!plain.includes("**"));
  });

  test("a long markdown description is truncated without leftover asterisks", () => {
    const source =
      "وكيل ذكي يحول صورة المنتج إلى صفحة منتج كاملة. **ما هو المنتج؟** حزمة ملفات فيها الوكيل ونسخة برومبت وقوالب ودليل PDF يشرح الخطوات خطوة بخطوة مع تفاصيل إضافية طويلة بما يكفي لتجاوز حد الميتا.";
    const meta = productMetaDescription(source, "fallback");
    assert.ok(meta.length <= 161);
    assert.ok(!meta.includes("**"));
    assert.ok(!meta.includes("**ما هو ال"));
    assert.ok(!meta.includes("<"));
  });

  test("empty description uses the fallback", () => {
    assert.equal(productMetaDescription(null, "Sample product on Saiflow"), "Sample product on Saiflow");
  });
});

describe("product JSON-LD uses only real listing fields", () => {
  test("Offer carries the stored price and currency", () => {
    const data = buildProductJsonLd({
      name: "دفتر تجريبي",
      description: "**دفتر** للتخطيط",
      price: 49,
      currency: "SAR",
      image: "/placeholder.png",
      shopName: "متجر تجريبي",
      shopSlug: "demo-store",
      productSlug: "demo-planner",
      salesOpen: true,
    });
    assert.equal(data["@type"], "Product");
    assert.equal(data.name, "دفتر تجريبي");
    assert.equal(data.description, "دفتر للتخطيط");
    assert.equal(data.image, "https://www.saiflow.io/placeholder.png");
    const offer = data.offers as Record<string, string>;
    assert.equal(offer.price, "49.00");
    assert.equal(offer.priceCurrency, "SAR");
    assert.equal(offer.availability, "https://schema.org/InStock");
    assert.equal(data.aggregateRating, undefined);
  });

  test("ratings appear only when a real review count is passed", () => {
    const data = buildProductJsonLd({
      name: "دفتر تجريبي",
      description: null,
      price: 20,
      currency: "SAR",
      image: null,
      shopName: "متجر تجريبي",
      shopSlug: "demo-store",
      productSlug: "demo-planner",
      salesOpen: false,
      reviewCount: 2,
      reviewAverage: 4.5,
    });
    const rating = data.aggregateRating as Record<string, number>;
    assert.equal(rating.reviewCount, 2);
    assert.equal(rating.ratingValue, 4.5);
    const offer = data.offers as Record<string, string>;
    assert.equal(offer.availability, "https://schema.org/OutOfStock");
  });

  test("serialized JSON cannot break out of the script tag", () => {
    const json = serializeJsonLd({ name: "</script><script>alert(1)" });
    assert.ok(!json.includes("</script>"));
    assert.match(json, /\\u003c/);
  });
});

describe("store search and sort", () => {
  const products = [
    { name: "دفتر أسبوعي", description: "تخطيط **أسبوعي**", price: 30, createdAt: "2026-01-02" },
    { name: "قوالب إنجليزية", description: "English templates", price: 10, createdAt: "2026-01-03" },
    { name: "كتاب أطفال", description: "قصة قصيرة", price: 20, createdAt: "2026-01-01" },
  ];

  test("search matches name or description", () => {
    assert.equal(matchesShopQuery(products[0], "أسبوعي"), true);
    assert.equal(matchesShopQuery(products[1], "templates"), true);
    assert.equal(matchesShopQuery(products[2], "أسبوعي"), false);
  });

  test("price sort is numeric", () => {
    const low = sortShopProducts(products, "price-asc").map((p) => p.price);
    assert.deepEqual(low, [10, 20, 30]);
    const high = sortShopProducts(products, "price-desc").map((p) => p.price);
    assert.deepEqual(high, [30, 20, 10]);
  });

  test("query string parsing ignores unknown sort values", () => {
    assert.deepEqual(parseShopFilters({ q: " دفتر ", sort: "popular" }), { q: "دفتر", sort: "newest" });
    assert.equal(shopHref("demo-store", { sort: "price-asc", q: "دفتر" }), "/shop/demo-store?q=%D8%AF%D9%81%D8%AA%D8%B1&sort=price-asc");
  });
});

describe("pages use the shared helpers", () => {
  test("product and store pages render formatted descriptions and cleaned meta", () => {
    const product = read("app/shop/[slug]/product/[productSlug]/page.tsx");
    const store = read("app/shop/[slug]/page.tsx");
    assert.ok(product.includes("productMetaDescription"));
    assert.ok(product.includes("<ProductDescription"));
    assert.ok(product.includes("buildProductJsonLd"));
    assert.ok(product.includes("<RelatedProducts"));
    assert.ok(!product.includes("product.description?.slice(0, 160)"));
    assert.ok(store.includes("parseShopFilters"));
    assert.ok(store.includes("<ProductDescription"));
    assert.ok(store.includes('id="shop-search"'));
  });

  test("the owner editor shows a live preview", () => {
    assert.ok(read("app/dashboard/shop/[slug]/product/[productSlug]/edit/page.tsx").includes("<ProductDescriptionPreview"));
    assert.ok(read("app/dashboard/shop/[slug]/add-product/page.tsx").includes("<ProductDescriptionPreview"));
  });

  test("homepage has a canonical and buyer-focused meta, and /agents sets twitter", () => {
    const home = read("app/page.tsx");
    const agents = read("app/agents/page.tsx");
    const ar = JSON.parse(read("messages/ar.json"));
    const en = JSON.parse(read("messages/en.json"));
    assert.match(home, /alternates:\s*\{\s*canonical/);
    assert.ok(!ar.meta.description.includes("عمولة"));
    assert.ok(!en.meta.description.includes("commission"));
    assert.ok(!ar.meta.description.includes("قبل الإطلاق"));
    assert.ok(!/before launch/i.test(en.meta.description));
    assert.ok(agents.includes("twitter:"));
    assert.ok(!agents.includes("عمولة"));
  });
});
