/**
 * English homepage copy must describe the catalog that is actually on sale.
 * The terms summary says the stores currently selling are SaiFlow's own.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const en = JSON.parse(readFileSync(resolve(ROOT, "messages/en.json"), "utf8")) as {
  home: {
    paths: { buy: { body: string } };
    featured: { subtitle: string };
  };
  meta: { title: string; description: string };
};
const ar = JSON.parse(readFileSync(resolve(ROOT, "messages/ar.json"), "utf8")) as {
  home: {
    paths: { buy: { body: string } };
    featured: { subtitle: string };
  };
};

describe("English homepage copy matches the stores that sell today", () => {
  test("the buy path and featured products no longer say independent creators", () => {
    assert.equal(
      en.home.paths.buy.body,
      "Discover books, courses, templates, designs and digital tools available on SaiFlow.",
    );
    assert.equal(
      en.home.featured.subtitle,
      "Digital products available on SaiFlow — ready to buy and download.",
    );
    const home = JSON.stringify(en.home);
    assert.doesNotMatch(home, /independent creators/i);
  });

  test("English homepage metadata does not claim independent-creator inventory", () => {
    assert.doesNotMatch(en.meta.title, /independent creators/i);
    assert.doesNotMatch(en.meta.description, /independent creators/i);
  });

  test("Arabic homepage copy is left unchanged", () => {
    assert.equal(ar.home.paths.buy.body, "اكتشف كتبًا ودورات وقوالب وتصاميم وأدوات رقمية من صُنّاع مستقلين.");
    assert.equal(ar.home.featured.subtitle, "منتجات رقمية من صُنّاع مستقلين — جاهزة للشراء والتحميل.");
  });
});
