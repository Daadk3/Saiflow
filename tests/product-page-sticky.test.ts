/**
 * On a public product page the sticky buy bar and the site-wide mobile
 * "set up your shop" button must not share the same bottom strip.
 * Purchase behaviour is unchanged: the buy bar still renders the same
 * BuyButton, and checkout is not touched here.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { isPublicProductPath } from "@/lib/product-page-path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("product page paths", () => {
  test("Arabic and English product URLs are recognised", () => {
    assert.equal(isPublicProductPath("/shop/demo-store/product/demo-planner"), true);
    assert.equal(isPublicProductPath("/en/shop/demo-store/product/demo-planner"), true);
    assert.equal(isPublicProductPath("/shop/demo-store/product/demo-planner/"), true);
  });

  test("store, browse and home paths are not product pages", () => {
    assert.equal(isPublicProductPath("/shop/demo-store"), false);
    assert.equal(isPublicProductPath("/browse"), false);
    assert.equal(isPublicProductPath("/"), false);
    assert.equal(isPublicProductPath("/en"), false);
    assert.equal(isPublicProductPath(null), false);
  });
});

describe("the two mobile bars never share the bottom of a product page", () => {
  test("the site CTA hides itself on product paths", () => {
    const src = read("components/StickyMobileCTA.tsx");
    assert.ok(src.includes("isPublicProductPath"));
    assert.ok(src.includes("isPublicProductPath(pathname)"));
  });

  test("the product buy bar stays, with room for content and the footer", () => {
    const page = read("app/shop/[slug]/product/[productSlug]/page.tsx");
    const footer = read("components/Footer.tsx");
    assert.ok(page.includes("data-product-buy-bar"));
    assert.ok(page.includes("<BuyButton"));
    assert.ok(page.includes("pb-48 lg:pb-0"));
    assert.ok(footer.includes("pb-48 lg:pb-16"));
  });

  test("the sticky bar shows the unavailable message once, in a compact control", () => {
    const page = read("app/shop/[slug]/product/[productSlug]/page.tsx");
    const button = read("app/shop/[slug]/product/[productSlug]/BuyButton.tsx");
    assert.match(page, /<BuyButton checkoutHref=\{checkoutHref\} sellable preLaunchMode=\{preLaunchMode\} compact \/>/);
    assert.match(page, /\{purchaseBar\}/);
    assert.match(button, /if \(compact\) \{[\s\S]*preLaunch\.comingSoon/);
    const compactBlock = button.slice(button.indexOf("if (compact)"), button.indexOf("return (\n      <div className=\"space-y-3\">"));
    assert.ok(!compactBlock.includes("checkoutDisabled"));
  });
});
