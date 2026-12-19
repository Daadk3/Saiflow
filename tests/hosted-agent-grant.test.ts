/**
 * Hosted مجيب: messages granted for a paid pass order
 * (lib/hosted-agents/grant), against the in-memory stand-in in
 * tests/hosted-agent-fake-db.ts.
 *
 * - one paid order grants 300;
 * - the same order processed twice (one after another, or at once) still 300;
 * - a second order by the same address tops up to 600, on the same row;
 * - the address is trimmed and lower-cased;
 * - a non-pass product, the pass slug in another shop, or in a shop called
 *   sahab-store whose id is not KIT_LAUNCH_SHOP_ID, grants nothing;
 * - KIT_LAUNCH_SHOP_ID unset grants nothing and runs no query;
 * - an empty buyer email grants nothing and logs identifiers only;
 * - the grant lives in the fulfilment transaction: if that transaction
 *   fails, the grant is undone with it;
 * - both payment paths call it inside the transaction that creates the
 *   Order, and the dormant Stripe path does not.
 */

import { test, describe, before, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakeDb } from "./hosted-agent-fake-db.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

const db = createFakeDb();
const FOUNDER = "shop_founder";
const ORIGINAL_SHOP_ID = process.env.KIT_LAUNCH_SHOP_ID;

let grant: typeof import("@/lib/hosted-agents/grant");

before(async () => {
  mock.module("@/lib/prisma", { namedExports: { prisma: db.prisma } });
  grant = await import("@/lib/hosted-agents/grant");
});

after(() => {
  if (ORIGINAL_SHOP_ID === undefined) delete process.env.KIT_LAUNCH_SHOP_ID;
  else process.env.KIT_LAUNCH_SHOP_ID = ORIGINAL_SHOP_ID;
});

beforeEach(() => {
  process.env.KIT_LAUNCH_SHOP_ID = FOUNDER;
  db.state.instances.clear();
  db.state.grants.clear();
  db.state.products.clear();
  db.state.sql = [];
  db.state.products.set("prod_pass", { id: "prod_pass", slug: "hosted-agent-mujeeb", shop: { id: FOUNDER, slug: "sahab-store" } });
  db.state.products.set("prod_kit", { id: "prod_kit", slug: "agent-kit-customer-service", shop: { id: FOUNDER, slug: "sahab-store" } });
  db.state.products.set("prod_other_shop", { id: "prod_other_shop", slug: "hosted-agent-mujeeb", shop: { id: "shop_x", slug: "someone" } });
  db.state.products.set("prod_fake_sahab", { id: "prod_fake_sahab", slug: "hosted-agent-mujeeb", shop: { id: "shop_y", slug: "sahab-store" } });
});

/** Runs the grant the way fulfil does: inside one interactive transaction. */
const fulfil = (order: { id: string; productId: string; customerEmail: string | null }) =>
  db.prisma.$transaction((tx) => grant.grantHostedAgentForOrder(tx as never, order));

const instances = () => [...db.state.instances.values()];

describe("grantHostedAgentForOrder", () => {
  test("one paid order grants 300", async () => {
    const out = await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" });
    assert.equal(out.granted, true);
    assert.equal(instances().length, 1);
    const row = instances()[0];
    assert.equal(row.messagesTotal, 300);
    assert.equal(row.messagesUsed, 0);
    assert.equal(row.ownerEmail, "buyer@example.com");
    assert.equal(row.agentSlug, "customer-service");
    assert.equal(row.publicEnabled, true);
    assert.match(row.publicSlug, /^[A-Za-z0-9_-]{16,}$/);
    assert.deepEqual(db.state.grants.get("order_1"), { orderId: "order_1", instanceId: row.id, messages: 300 });
  });

  test("the same order processed twice still grants 300", async () => {
    await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" });
    const again = await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" });
    assert.deepEqual(again, { granted: false, reason: "already_granted" });
    assert.equal(instances()[0].messagesTotal, 300);
    assert.equal(db.state.grants.size, 1);
  });

  test("the same order processed twice at once still grants 300", async () => {
    await Promise.all([
      fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" }),
      fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" }),
    ]);
    assert.equal(instances().length, 1);
    assert.equal(instances()[0].messagesTotal, 300);
  });

  test("a second purchase by the same email tops up to 600 on the same row", async () => {
    await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" });
    const first = instances()[0];
    db.state.instances.get(first.id)!.messagesUsed = 120;
    await fulfil({ id: "order_2", productId: "prod_pass", customerEmail: "  Buyer@Example.COM " });
    assert.equal(instances().length, 1);
    const row = instances()[0];
    assert.equal(row.id, first.id);
    assert.equal(row.publicSlug, first.publicSlug, "a top-up keeps the shared link");
    assert.equal(row.messagesTotal, 600);
    assert.equal(row.messagesUsed, 120);
  });

  test("two buyers get two separate instances", async () => {
    await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "a@example.com" });
    await fulfil({ id: "order_2", productId: "prod_pass", customerEmail: "b@example.com" });
    assert.equal(instances().length, 2);
    assert.notEqual(instances()[0].publicSlug, instances()[1].publicSlug);
    assert.ok(instances().every((row) => row.messagesTotal === 300));
  });

  test("a non-pass product grants nothing", async () => {
    for (const productId of ["prod_kit", "prod_other_shop", "prod_fake_sahab", "prod_missing"]) {
      const out = await fulfil({ id: `order_${productId}`, productId, customerEmail: "buyer@example.com" });
      assert.deepEqual(out, { granted: false, reason: "not_pass" }, productId);
    }
    assert.equal(instances().length, 0);
    assert.equal(db.state.grants.size, 0);
    assert.equal(db.state.sql.length, 0, "no write was attempted");
  });

  test("KIT_LAUNCH_SHOP_ID unset grants nothing and reads nothing", async () => {
    delete process.env.KIT_LAUNCH_SHOP_ID;
    const read = mock.method(db.prisma.product, "findUnique");
    try {
      const out = await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "buyer@example.com" });
      assert.deepEqual(out, { granted: false, reason: "not_pass" });
      assert.equal(read.mock.callCount(), 0);
    } finally {
      read.mock.restore();
    }
    process.env.KIT_LAUNCH_SHOP_ID = "   ";
    assert.deepEqual(await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "b@example.com" }), {
      granted: false,
      reason: "not_pass",
    });
    assert.equal(instances().length, 0);
  });

  test("an empty buyer email grants nothing and logs identifiers only", async () => {
    const warn = mock.method(console, "warn", () => {});
    try {
      for (const customerEmail of ["", "   ", null]) {
        const out = await fulfil({ id: "order_secret_123456", productId: "prod_pass", customerEmail });
        assert.deepEqual(out, { granted: false, reason: "no_email" });
      }
      assert.equal(warn.mock.callCount(), 3);
      const logged = JSON.stringify(warn.mock.calls.map((c) => c.arguments));
      assert.ok(!logged.includes("order_secret_123456"), "order id is redacted in logs");
    } finally {
      warn.mock.restore();
    }
    assert.equal(instances().length, 0);
    assert.equal(db.state.grants.size, 0);
  });

  test("the grant is undone when the fulfilment transaction fails after it", async () => {
    await assert.rejects(
      db.prisma.$transaction(async (tx) => {
        await grant.grantHostedAgentForOrder(tx as never, { id: "order_1", productId: "prod_pass", customerEmail: "a@example.com" });
        throw new Error("receipt write failed");
      }),
      /receipt write failed/,
    );
    assert.equal(instances().length, 0);
    assert.equal(db.state.grants.size, 0);
  });

  test("a top-up undone with its transaction leaves the earlier grant alone", async () => {
    await fulfil({ id: "order_1", productId: "prod_pass", customerEmail: "a@example.com" });
    await assert.rejects(
      db.prisma.$transaction(async (tx) => {
        await grant.grantHostedAgentForOrder(tx as never, { id: "order_2", productId: "prod_pass", customerEmail: "a@example.com" });
        throw new Error("boom");
      }),
    );
    assert.equal(instances()[0].messagesTotal, 300);
    assert.deepEqual([...db.state.grants.keys()], ["order_1"]);
  });
});

describe("where the grant is called", () => {
  const callPattern =
    /await countDiscountUse\(tx, session\);\s*(?:\/\/[^\n]*\n\s*)*await grantHostedAgentForOrder\(tx, \{\s*id: created\.id,\s*productId: session\.productId,\s*customerEmail: session\.buyerEmail,?\s*\}\);/;

  test("Geidea fulfil grants inside the Order transaction", () => {
    const src = read("app/api/webhooks/geidea/route.ts");
    assert.match(src, /import \{ grantHostedAgentForOrder \} from "@\/lib\/hosted-agents\/grant";/);
    assert.match(src, callPattern);
    const txStart = src.indexOf("$transaction");
    const call = src.indexOf("await grantHostedAgentForOrder(");
    assert.ok(txStart > -1 && call > txStart, "called after the transaction opens");
    assert.equal(src.match(/grantHostedAgentForOrder\(/g)?.length, 1);
  });

  test("PayPal fulfil grants inside the Order transaction", () => {
    const src = read("lib/payments/paypal/fulfil.ts");
    assert.match(src, /import \{ grantHostedAgentForOrder \} from "@\/lib\/hosted-agents\/grant";/);
    assert.match(src, callPattern);
    assert.equal(src.match(/grantHostedAgentForOrder\(/g)?.length, 1);
  });

  test("the grant helper never creates or edits a product", () => {
    const src = read("lib/hosted-agents/grant.ts");
    assert.doesNotMatch(src, /product\.(create|update|upsert|delete)/);
    assert.doesNotMatch(src, /order\.(create|update|upsert|delete)/);
  });
});
