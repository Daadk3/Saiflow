/**
 * Live kits for /agents (lib/agents/kit-listings), against a Prisma stand-in.
 *
 * The stand-in answers findMany the way the database would: it applies the
 * shop and slug filter from the query, and SELLABLE_PRODUCT_WHERE through
 * its in-memory twin isSellable (tests/sellable.test.ts keeps those two in
 * agreement). The query is also checked directly, so a change that drops
 * SELLABLE_PRODUCT_WHERE fails here.
 *
 * - only sellable kits of the founder shop id from env are returned;
 * - empty when KIT_LAUNCH_SHOP_ID is unset or blank, or when Prisma throws;
 * - the right slug in another shop (or on the founder slug with another id)
 *   is ignored;
 * - unapproved, inactive, sales-off, suspended-shop and unsafe-file products
 *   are ignored;
 * - only slug, price and currency are read.
 */

import { test, describe, before, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import type { FileScanStatus, ModerationStatus } from "@prisma/client";

type Row = {
  id: string;
  slug: string;
  price: { toString(): string };
  currency: string;
  isActive: boolean;
  moderationStatus: ModerationStatus;
  deliveryType: "FILE";
  fileKey: string | null;
  fileUrl: string | null;
  fileScanStatus: FileScanStatus;
  fileScanKey: string | null;
  deliverables: never[];
  shop: { id: string; slug: string; isActive: boolean; salesEnabled: boolean };
};

type FindManyArgs = {
  where: { AND: [unknown, { slug: { in: string[] }; shop: { id: string; slug: string } }] };
  select: Record<string, boolean>;
};

const FOUNDER_SHOP_ID = "shop_founder";
const founderShop = { id: FOUNDER_SHOP_ID, slug: "sahab-store", isActive: true, salesEnabled: true };

const state = {
  rows: [] as Row[],
  calls: [] as FindManyArgs[],
  throws: false,
};

let sellable: typeof import("@/lib/sellable");
let listings: typeof import("@/lib/agents/kit-listings");

const prisma = {
  product: {
    // Read by lib/file-safety at import (SAFE_DELIVERABLE_WHERE).
    fields: { fileKey: "fileKey" },
    findMany: async (args: FindManyArgs) => {
      state.calls.push(args);
      if (state.throws) throw new Error("db down");
      const [sellableWhere, filter] = args.where.AND;
      // Only the shared rule is honoured; anything else matches nothing.
      if (sellableWhere !== sellable.SELLABLE_PRODUCT_WHERE) return [];
      return state.rows
        .filter((row) => filter.slug.in.includes(row.slug))
        .filter((row) => row.shop.id === filter.shop.id && row.shop.slug === filter.shop.slug)
        .filter((row) => sellable.isSellable(row))
        .map((row) =>
          Object.fromEntries(Object.keys(args.select).map((key) => [key, row[key as keyof Row]])),
        );
    },
  },
};

const ORIGINAL_SHOP_ID = process.env.KIT_LAUNCH_SHOP_ID;

before(async () => {
  mock.module("@/lib/prisma", { namedExports: { prisma } });
  sellable = await import("@/lib/sellable");
  listings = await import("@/lib/agents/kit-listings");
});

after(() => {
  if (ORIGINAL_SHOP_ID === undefined) delete process.env.KIT_LAUNCH_SHOP_ID;
  else process.env.KIT_LAUNCH_SHOP_ID = ORIGINAL_SHOP_ID;
});

function kit(slug: string, overrides: Partial<Row> = {}): Row {
  return {
    id: `prod_${slug}`,
    slug,
    price: { toString: () => "PRICE_FROM_RECORD" },
    currency: "CUR",
    isActive: true,
    moderationStatus: "APPROVED",
    deliveryType: "FILE",
    fileKey: `key_${slug}`,
    fileUrl: `https://files.example/${slug}`,
    fileScanStatus: "SAFE",
    fileScanKey: `key_${slug}`,
    deliverables: [],
    shop: { ...founderShop },
    ...overrides,
  };
}

beforeEach(() => {
  process.env.KIT_LAUNCH_SHOP_ID = FOUNDER_SHOP_ID;
  state.rows = [];
  state.calls = [];
  state.throws = false;
});

describe("getLiveKits", () => {
  test("returns sellable kits of the founder shop, keyed by agent, with the record's price as text", async () => {
    state.rows = [kit("agent-kit-customer-service"), kit("agent-kit-sales", { currency: "SAR" })];
    const live = await listings.getLiveKits();
    assert.deepEqual(live, {
      "customer-service": {
        url: "/shop/sahab-store/product/agent-kit-customer-service",
        price: "PRICE_FROM_RECORD",
        currency: "CUR",
      },
      sales: { url: "/shop/sahab-store/product/agent-kit-sales", price: "PRICE_FROM_RECORD", currency: "SAR" },
    });
  });

  test("the query uses SELLABLE_PRODUCT_WHERE, the eight slugs and the founder shop id from env", async () => {
    await listings.getLiveKits();
    assert.equal(state.calls.length, 1);
    const [sellableWhere, filter] = state.calls[0].where.AND;
    assert.equal(sellableWhere, sellable.SELLABLE_PRODUCT_WHERE);
    assert.deepEqual(filter.shop, { id: FOUNDER_SHOP_ID, slug: "sahab-store" });
    assert.deepEqual([...filter.slug.in].sort(), [
      "agent-kit-appointments",
      "agent-kit-bookkeeping",
      "agent-kit-content-writer",
      "agent-kit-customer-service",
      "agent-kit-personal-assistant",
      "agent-kit-research",
      "agent-kit-sales",
      "agent-kit-social-media",
    ]);
  });

  test("reads only slug, price and currency: no file key or file url", async () => {
    await listings.getLiveKits();
    assert.deepEqual(state.calls[0].select, { slug: true, price: true, currency: true });
  });

  for (const value of [undefined, "", "   "]) {
    test(`empty, without a query, when KIT_LAUNCH_SHOP_ID=${JSON.stringify(value)}`, async () => {
      if (value === undefined) delete process.env.KIT_LAUNCH_SHOP_ID;
      else process.env.KIT_LAUNCH_SHOP_ID = value;
      state.rows = [kit("agent-kit-customer-service")];
      assert.deepEqual(await listings.getLiveKits(), {});
      assert.equal(state.calls.length, 0);
    });
  }

  test("empty when Prisma throws", async () => {
    state.rows = [kit("agent-kit-customer-service")];
    state.throws = true;
    const warn = mock.method(console, "warn", () => {});
    let live;
    try {
      live = await listings.getLiveKits();
    } finally {
      warn.mock.restore();
    }
    assert.deepEqual(live, {});
  });

  test("the right slug in another shop, or on the founder slug with another id, is ignored", async () => {
    state.rows = [
      kit("agent-kit-sales", { shop: { ...founderShop, id: "shop_other", slug: "someone-else" } }),
      kit("agent-kit-research", { shop: { ...founderShop, id: "shop_impostor" } }),
      kit("agent-kit-bookkeeping", { shop: { ...founderShop, slug: "daad-s-store" } }),
    ];
    assert.deepEqual(await listings.getLiveKits(), {});
  });

  test("unapproved, inactive, sales-off, suspended-shop or unsafe-file kits are ignored", async () => {
    state.rows = [
      kit("agent-kit-customer-service", { moderationStatus: "PENDING" }),
      kit("agent-kit-content-writer", { isActive: false }),
      kit("agent-kit-sales", { shop: { ...founderShop, salesEnabled: false } }),
      kit("agent-kit-bookkeeping", { shop: { ...founderShop, isActive: false } }),
      kit("agent-kit-social-media", { fileScanStatus: "PENDING_SCAN" }),
      kit("agent-kit-appointments", { fileScanKey: "an_older_file" }),
      kit("agent-kit-research", { moderationStatus: "REJECTED" }),
      // The one kit that passes everything.
      kit("agent-kit-personal-assistant"),
    ];
    assert.deepEqual(Object.keys(await listings.getLiveKits()), ["personal-assistant"]);
  });

  test("a product with any other slug never shows, even in the founder shop", async () => {
    state.rows = [kit("agent-kit-unknown"), kit("clinic-starter-pack")];
    assert.deepEqual(await listings.getLiveKits(), {});
  });

  test("the link is the product page, never a file or download route", async () => {
    state.rows = [kit("agent-kit-customer-service")];
    const live = await listings.getLiveKits();
    const url = live["customer-service"].url;
    assert.equal(url, "/shop/sahab-store/product/agent-kit-customer-service");
    assert.equal(/download|\/api\/|files\.example|kits\/|\.docx/i.test(url), false);
  });
});
