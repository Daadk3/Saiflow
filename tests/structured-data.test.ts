/**
 * Site-wide WebApplication JSON-LD describes what SaiFlow offers today.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(ROOT, "components/StructuredData.tsx"), "utf8");

describe("site-wide WebApplication structured data", () => {
  test("the existing WebApplication shape is kept", () => {
    assert.match(src, /"@type": "WebApplication"/);
    assert.match(src, /"name": "Saiflow"/);
    assert.match(src, /"url": "https:\/\/www\.saiflow\.io"/);
    assert.match(src, /"applicationCategory": "BusinessApplication"/);
    assert.match(src, /"operatingSystem": "Web"/);
    assert.match(src, /"@type": "Offer"/);
    assert.match(src, /"price": "0"/);
    assert.match(src, /"priceCurrency": "SAR"/);
  });

  test("the description matches the Arabic-first digital-products platform and does not mention memberships", () => {
    assert.match(
      src,
      /"description": "An Arabic-first platform for digital products in Arabic and English"/,
    );
    assert.doesNotMatch(src, /memberships/i);
    assert.doesNotMatch(src, /"@type": "Product"/);
  });
});
