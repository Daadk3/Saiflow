/**
 * The public sitemap must not advertise URLs the site will not serve, and
 * must not list the internal test store.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  INTERNAL_TEST_STORE_SLUG,
  isInternalTestStoreSlug,
  isSitemapShopSlug,
  shopSitemapEntries,
} from "../lib/sitemap-shops.ts";
import { internalTestStoreRobots } from "../lib/internal-test-store.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");
const BASE = "https://www.saiflow.io";

describe("sitemap shop eligibility", () => {
  test("an empty store slug is not a sitemap URL", () => {
    assert.equal(isSitemapShopSlug(""), false);
    assert.equal(isSitemapShopSlug("   "), false);
    assert.equal(isSitemapShopSlug(null), false);
    assert.equal(isSitemapShopSlug(undefined), false);
  });

  test("the internal test store is excluded, and other stores stay eligible", () => {
    assert.equal(INTERNAL_TEST_STORE_SLUG, "saiflow-test-store");
    assert.equal(isSitemapShopSlug("saiflow-test-store"), false);
    assert.equal(isSitemapShopSlug("sahab-store"), true);
    assert.equal(isSitemapShopSlug("novasphere-ai"), true);
  });

  test("entries skip empty slugs and the test store, including product pages", () => {
    const entries = shopSitemapEntries(BASE, [
      { slug: "", products: [{ slug: "hidden" }] },
      { slug: "saiflow-test-store", products: [{ slug: "sample" }] },
      { slug: "sahab-store", products: [{ slug: "planner" }, { slug: "" }] },
    ]);
    assert.deepEqual(
      entries.map((entry) => entry.url),
      [
        "https://www.saiflow.io/shop/sahab-store",
        "https://www.saiflow.io/shop/sahab-store/product/planner",
      ],
    );
    assert.ok(!entries.some((entry) => entry.url === "https://www.saiflow.io/shop/"));
    assert.ok(!entries.some((entry) => entry.url.includes("/shop/saiflow-test-store")));
  });

  test("the sitemap builds shop URLs through the shared eligibility helper", () => {
    const src = read("app/sitemap.ts");
    assert.match(src, /shopSitemapEntries\(BASE, shops\)/);
    assert.doesNotMatch(src, /\$\{BASE\}\/shop\/\$\{shop\.slug\}/);
  });
});

describe("the internal test store stays reachable and is marked noindex", () => {
  test("the slug helper matches only the test store", () => {
    assert.equal(isInternalTestStoreSlug("saiflow-test-store"), true);
    assert.equal(isInternalTestStoreSlug("sahab-store"), false);
  });

  test("robots metadata is noindex only for the test store", () => {
    assert.deepEqual(internalTestStoreRobots("saiflow-test-store"), {
      index: false,
      follow: false,
    });
    assert.equal(internalTestStoreRobots("sahab-store"), undefined);
  });

  test("the public store and product pages apply that robots rule", () => {
    for (const file of [
      "app/shop/[slug]/page.tsx",
      "app/shop/[slug]/product/[productSlug]/page.tsx",
    ]) {
      const src = read(file);
      assert.match(src, /internalTestStoreRobots\(slug\)/);
      assert.match(src, /\.\.\.\(robots \? \{ robots \} : \{\}\)/);
    }
  });
});
