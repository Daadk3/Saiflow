/**
 * Discount codes.
 *
 * The rules (rounding, validity), the preview endpoint a buyer's "Apply"
 * button calls, and the seller's routes. The payment paths themselves are
 * covered where they live: geidea-checkout, geidea-callback-route and
 * paypal-checkout each have a discount section.
 *
 * The stores-never-mix cases are here: a member of one shop cannot read,
 * create or switch another shop's codes, cannot attach a code to another
 * shop's product, and another shop's code never lowers a price.
 */

import { test, describe, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyPercentOff,
  codeProblem,
  hasCode,
  normalizeCode,
  validPercentOff,
  type CodeRow,
} from "../lib/discounts/code.ts";
import { parseNewCode } from "../lib/discounts/input.ts";
import { saleBreakdown, fromHalalas } from "../lib/pricing.ts";

type Row = Record<string, unknown>;

const NOW = new Date("2026-12-15T12:00:00Z");

const db: { shops: Row[]; products: Row[]; codes: Row[] } = { shops: [], products: [], codes: [] };
const state: { session: { user: { email: string } } | null } = { session: null };
let ipCounter = 0;

function flatMatch(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => (typeof v === "object" && v !== null ? true : row[k] === v));
}

const fakePrisma = {
  shop: {
    findUnique: async ({ where }: { where: { slug: string } }) => {
      const shop = db.shops.find((s) => s.slug === where.slug);
      return shop ? { id: shop.id, shopUsers: shop.shopUsers } : null;
    },
  },
  product: {
    fields: { fileKey: { _toFieldRef: "Product.fileKey" } },
    // The sellable rule itself is tested elsewhere; here a row says whether it passes.
    findFirst: async ({ where }: { where: Row }) => {
      const wantsSellable = "shop" in where;
      const row = db.products.find(
        (p) =>
          p.id === where.id &&
          (where.shopId === undefined || p.shopId === where.shopId) &&
          (!wantsSellable || p.sellable === true)
      );
      return row ? { ...row } : null;
    },
    findMany: async ({ where }: { where: Row }) =>
      db.products.filter((p) => flatMatch(p, where)).map((p) => ({ id: p.id, name: p.name })),
  },
  discountCode: {
    findUnique: async ({ where }: { where: { shopId_code: { shopId: string; code: string } } }) => {
      const { shopId, code } = where.shopId_code;
      const row = db.codes.find((c) => c.shopId === shopId && c.code === code);
      return row ? { ...row } : null;
    },
    findMany: async ({ where }: { where: Row }) =>
      db.codes.filter((c) => flatMatch(c, where)).map((c) => ({ ...c, product: null })),
    count: async ({ where }: { where: Row }) => db.codes.filter((c) => flatMatch(c, where)).length,
    create: async ({ data }: { data: Row }) => {
      if (db.codes.some((c) => c.shopId === data.shopId && c.code === data.code)) {
        throw Object.assign(new Error("unique"), { code: "P2002" });
      }
      const row = { id: `code_${db.codes.length + 1}`, usedCount: 0, active: true, createdAt: NOW, ...data };
      db.codes.push(row);
      return { ...row, product: null };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      let count = 0;
      for (const row of db.codes) {
        if (flatMatch(row, where)) {
          Object.assign(row, data);
          count++;
        }
      }
      return { count };
    },
  },
};

function codeRow(over: Row = {}): Row {
  return {
    id: "code_a",
    shopId: "shop_a",
    code: "SAVE20",
    percentOff: 20,
    productId: null,
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    active: true,
    createdAt: NOW,
    ...over,
  };
}

// Loaded after the mocks: this module imports the sign-in configuration.
let decideDiscountAccess: typeof import("../lib/discounts/access.ts").decideDiscountAccess;
let checkPOST: (req: Request) => Promise<Response>;
let listGET: (req: Request, ctx: { params: Promise<{ slug: string }> }) => Promise<Response>;
let createPOST: (req: Request, ctx: { params: Promise<{ slug: string }> }) => Promise<Response>;
let togglePATCH: (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => Promise<Response>;

before(async () => {
  process.env.ADMIN_EMAILS = "founder@admin.test";
  mock.module("@/lib/prisma", { namedExports: { prisma: fakePrisma } });
  mock.module("next-auth", { namedExports: { getServerSession: async () => state.session } });
  mock.module("@/app/api/auth/authOptions", { namedExports: { authOptions: {} } });
  mock.module("@/lib/payments/paypal/config", { namedExports: { payPalConfig: () => null } });
  decideDiscountAccess = (await import("../lib/discounts/access.ts")).decideDiscountAccess;
  checkPOST = (await import("../app/api/discount-codes/check/route.ts")).POST;
  const list = await import("../app/api/shops/[slug]/discount-codes/route.ts");
  listGET = list.GET;
  createPOST = list.POST;
  togglePATCH = (await import("../app/api/shops/[slug]/discount-codes/[id]/route.ts")).PATCH;
});

beforeEach(() => {
  state.session = null;
  db.shops = [
    { id: "shop_a", slug: "shop-a", shopUsers: [{ user: { email: "owner-a@example.com" } }, { user: { email: "helper-a@example.com" } }] },
    { id: "shop_b", slug: "shop-b", shopUsers: [{ user: { email: "owner-b@example.com" } }] },
  ];
  db.products = [
    { id: "prod_a", shopId: "shop_a", name: "A kit", price: "49.00", currency: "SAR", sellable: true },
    { id: "prod_a2", shopId: "shop_a", name: "A guide", price: "19.99", currency: "SAR", sellable: true },
    { id: "prod_b", shopId: "shop_b", name: "B kit", price: "49.00", currency: "SAR", sellable: true },
    { id: "prod_hidden", shopId: "shop_a", name: "Draft", price: "49.00", currency: "SAR", sellable: false },
  ];
  db.codes = [];
});

/** A fresh address per request, so the tests are not each other's rate limit. */
function request(method: string, body?: unknown, ip?: string): Request {
  return new Request("https://saiflow.test/api", {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip ?? `203.0.113.${++ipCounter % 250}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A response body, loosely: the fields these tests read. */
interface Body {
  [key: string]: unknown;
  codes: Row[];
  products: Row[];
}

async function read(res: Response): Promise<{ status: number; body: Body }> {
  return { status: res.status, body: (await res.json()) as Body };
}

const check = (body: unknown, ip?: string) => checkPOST(request("POST", body, ip)).then(read);
const list = (slug: string) => listGET(request("GET"), { params: Promise.resolve({ slug }) }).then(read);
const create = (slug: string, body: unknown) =>
  createPOST(request("POST", body), { params: Promise.resolve({ slug }) }).then(read);
const toggle = (slug: string, id: string, body: unknown) =>
  togglePATCH(request("PATCH", body), { params: Promise.resolve({ slug, id }) }).then(read);

function signIn(email: string | null) {
  state.session = email ? { user: { email } } : null;
}

describe("rounding", () => {
  const cases: Array<[price: number, percent: number, off: number, pay: number]> = [
    [10000, 15, 1500, 8500],
    [1999, 15, 300, 1699], // 299.85 halalas rounds up
    [50, 25, 13, 37], // 12.5 halalas rounds half up
    [4900, 20, 980, 3920],
    [4900, 33, 1617, 3283],
    [999, 10, 100, 899], // 99.9 rounds up
    [333, 50, 167, 166], // 166.5 rounds half up
    [1, 1, 0, 1], // 0.01 halalas rounds to nothing off
    [1, 99, 1, 0], // nothing left to pay
    [4900, 100, 4900, 0],
  ];
  for (const [price, percent, off, pay] of cases) {
    test(`${fromHalalas(price)} SAR at ${percent}% is ${fromHalalas(off)} off, ${fromHalalas(pay)} paid`, () => {
      const split = applyPercentOff(price, percent);
      assert.equal(split.discountHalalas, off);
      assert.equal(split.finalHalalas, pay);
    });
  }

  test("price = discount + amount paid, to the halala, for every price and percentage tried", () => {
    for (let price = 1; price <= 30_000; price += 37) {
      for (let percent = 1; percent <= 100; percent++) {
        const split = applyPercentOff(price, percent);
        assert.equal(split.discountHalalas + split.finalHalalas, price);
        assert.ok(Number.isInteger(split.discountHalalas) && split.discountHalalas >= 0);
        assert.ok(split.finalHalalas >= 0 && split.finalHalalas <= price);
      }
    }
  });

  test("anything that is not a whole percentage or a whole number of halalas is refused", () => {
    assert.throws(() => applyPercentOff(4900, 0));
    assert.throws(() => applyPercentOff(4900, 101));
    assert.throws(() => applyPercentOff(4900, 12.5));
    assert.throws(() => applyPercentOff(49.5, 10));
    assert.throws(() => applyPercentOff(-1, 10));
  });
});

describe("commission and payout follow the amount actually paid", () => {
  test("7% is taken from the discounted amount, not the full price", () => {
    const paid = applyPercentOff(4900, 20).finalHalalas; // 39.20 SAR
    const split = saleBreakdown(fromHalalas(paid));
    assert.ok(split);
    assert.equal(split.grossHalalas, 3920);
    assert.equal(split.commissionHalalas, 274); // 274.4 rounds down; the full price would give 343
    assert.equal(split.sellerNetHalalas, 3646);
    assert.equal(split.commissionHalalas + split.sellerNetHalalas, paid);
    assert.notEqual(split.commissionHalalas, saleBreakdown("49.00")?.commissionHalalas);
  });
});

describe("which codes may be used", () => {
  const target = { shopId: "shop_a", productId: "prod_a" };
  const base: CodeRow = {
    shopId: "shop_a",
    productId: null,
    percentOff: 20,
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    active: true,
  };

  test("a valid shop-wide code", () => assert.equal(codeProblem(base, target, NOW), null));
  test("a valid code for this product", () =>
    assert.equal(codeProblem({ ...base, productId: "prod_a" }, target, NOW), null));
  test("expired", () => {
    assert.equal(codeProblem({ ...base, expiresAt: new Date("2026-12-15T11:59:59Z") }, target, NOW), "expired");
    assert.equal(codeProblem({ ...base, expiresAt: NOW }, target, NOW), "expired", "the expiry instant itself is too late");
    assert.equal(codeProblem({ ...base, expiresAt: new Date("2026-12-15T12:00:01Z") }, target, NOW), null);
  });
  test("used up", () => {
    assert.equal(codeProblem({ ...base, maxUses: 5, usedCount: 5 }, target, NOW), "used_up");
    assert.equal(codeProblem({ ...base, maxUses: 5, usedCount: 6 }, target, NOW), "used_up");
    assert.equal(codeProblem({ ...base, maxUses: 5, usedCount: 4 }, target, NOW), null);
  });
  test("another shop's code", () =>
    assert.equal(codeProblem({ ...base, shopId: "shop_b" }, target, NOW), "wrong_shop"));
  test("a code for another product", () =>
    assert.equal(codeProblem({ ...base, productId: "prod_a2" }, target, NOW), "wrong_product"));
  test("turned off", () => assert.equal(codeProblem({ ...base, active: false }, target, NOW), "inactive"));
});

describe("what a code may look like", () => {
  test("stored uppercase and trimmed", () => {
    assert.equal(normalizeCode("  save20 "), "SAVE20");
    assert.equal(normalizeCode("Eid-2026_x"), "EID-2026_X");
  });
  test("anything else is no code at all", () => {
    for (const bad of ["", "ab", "a".repeat(33), "SAVE 20", "SAVE%", "خصم20", "-SAVE", "x".repeat(65), 20, null, undefined, {}]) {
      assert.equal(normalizeCode(bad), null, String(bad));
    }
  });
  test("blank means no code was entered", () => {
    assert.equal(hasCode(""), false);
    assert.equal(hasCode("   "), false);
    assert.equal(hasCode(undefined), false);
    assert.equal(hasCode("x"), true);
    assert.equal(hasCode(5), true);
  });
  test("a seller may create 1 to 99 percent; 100 is blocked", () => {
    assert.equal(validPercentOff(1), true);
    assert.equal(validPercentOff(99), true);
    assert.equal(validPercentOff(100), false);
    assert.equal(validPercentOff(0), false);
    assert.equal(validPercentOff(12.5), false);
    assert.equal(validPercentOff("20"), false);
  });
});

describe("a seller's new code", () => {
  test("the minimum: a code and a percentage", () => {
    const parsed = parseNewCode({ code: "save20", percentOff: 20 }, NOW);
    assert.deepEqual(parsed, {
      ok: true,
      value: { code: "SAVE20", percentOff: 20, productId: null, maxUses: null, expiresAt: null },
    });
  });
  test("every optional field", () => {
    const parsed = parseNewCode(
      { code: "EID", percentOff: 50, productId: "prod_a", maxUses: 10, expiresAt: "2027-01-01T00:00:00Z" },
      NOW
    );
    assert.ok(parsed.ok);
    assert.equal(parsed.value.productId, "prod_a");
    assert.equal(parsed.value.maxUses, 10);
    assert.equal(parsed.value.expiresAt?.toISOString(), "2027-01-01T00:00:00.000Z");
  });
  const refusals: Array<[string, Row, string]> = [
    ["a bad code", { code: "a b", percentOff: 20 }, "invalid_code"],
    ["100 percent", { code: "FREE", percentOff: 100 }, "invalid_percent"],
    ["zero percent", { code: "FREE", percentOff: 0 }, "invalid_percent"],
    ["a percentage as text", { code: "FREE", percentOff: "20" }, "invalid_percent"],
    ["a product that is not an id", { code: "ABC", percentOff: 20, productId: 5 }, "invalid_product"],
    ["a limit of zero", { code: "ABC", percentOff: 20, maxUses: 0 }, "invalid_max_uses"],
    ["a fractional limit", { code: "ABC", percentOff: 20, maxUses: 1.5 }, "invalid_max_uses"],
    ["an expiry in the past", { code: "ABC", percentOff: 20, expiresAt: "2026-01-01T00:00:00Z" }, "invalid_expiry"],
    ["an expiry that is not a date", { code: "ABC", percentOff: 20, expiresAt: "soon" }, "invalid_expiry"],
  ];
  for (const [name, body, error] of refusals) {
    test(`${name} is refused`, () => assert.deepEqual(parseNewCode(body, NOW), { ok: false, error }));
  }
});

describe("who may manage a shop's codes", () => {
  const shop = { id: "shop_a", shopUsers: [{ user: { email: "Owner-A@example.com" } }] };
  test("signed out: nothing", () => {
    assert.deepEqual(decideDiscountAccess(null, shop, false, "view"), { ok: false, status: 401, error: "Unauthorized" });
  });
  test("a member manages, whatever the letter case of the email", () => {
    assert.deepEqual(decideDiscountAccess("owner-a@example.com", shop, false, "manage"), {
      ok: true,
      shopId: "shop_a",
      canManage: true,
    });
  });
  test("a stranger is refused", () => {
    assert.equal(decideDiscountAccess("owner-b@example.com", shop, false, "view").ok, false);
    assert.equal(decideDiscountAccess("owner-b@example.com", shop, false, "manage").ok, false);
  });
  test("an admin may look, not change", () => {
    assert.deepEqual(decideDiscountAccess("founder@admin.test", shop, true, "view"), {
      ok: true,
      shopId: "shop_a",
      canManage: false,
    });
    assert.deepEqual(decideDiscountAccess("founder@admin.test", shop, true, "manage"), {
      ok: false,
      status: 403,
      error: "Access denied",
    });
  });
  test("an unknown shop", () => {
    assert.equal((decideDiscountAccess("owner-a@example.com", null, false, "view") as { status: number }).status, 404);
  });
});

describe("the Apply button's preview", () => {
  test("a valid code shows the new price, computed from the product row", async () => {
    db.codes = [codeRow()];
    const res = await check({ productId: "prod_a", code: " save20 ", price: "0.01", finalAmount: "0.01" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      code: "SAVE20",
      percentOff: 20,
      originalAmount: "49.00",
      discountAmount: "9.80",
      finalAmount: "39.20",
      currency: "SAR",
      amountUsd: null,
    });
  });

  test("it writes nothing: checking a code never counts as a use", async () => {
    db.codes = [codeRow({ maxUses: 1 })];
    const before = JSON.stringify(db);
    await check({ productId: "prod_a", code: "SAVE20" });
    await check({ productId: "prod_a", code: "SAVE20" });
    assert.equal(JSON.stringify(db), before);
  });

  test("every refusal is the same answer, so codes cannot be discovered", async () => {
    db.codes = [
      codeRow({ id: "c1", code: "EXPIRED", expiresAt: new Date("2020-01-01T00:00:00Z") }),
      codeRow({ id: "c2", code: "USEDUP", maxUses: 2, usedCount: 2 }),
      codeRow({ id: "c3", code: "OFF", active: false }),
      codeRow({ id: "c4", code: "OTHERPRODUCT", productId: "prod_a2" }),
      codeRow({ id: "c5", code: "SHOPB", shopId: "shop_b" }),
      codeRow({ id: "c6", code: "ALLOFIT", percentOff: 100 }),
      codeRow({ id: "c7", code: "GOOD" }),
    ];
    const attempts: unknown[] = [
      { productId: "prod_a", code: "EXPIRED" },
      { productId: "prod_a", code: "USEDUP" },
      { productId: "prod_a", code: "OFF" },
      { productId: "prod_a", code: "OTHERPRODUCT" },
      { productId: "prod_a", code: "SHOPB" }, // another shop's code
      { productId: "prod_a", code: "ALLOFIT" }, // would leave nothing to pay
      { productId: "prod_a", code: "NOSUCHCODE" },
      { productId: "prod_a", code: "not a code!" },
      { productId: "prod_a", code: "" },
      { productId: "prod_a" },
      { productId: "prod_a", code: 20 },
      { productId: "no_such_product", code: "GOOD" },
      { productId: "prod_hidden", code: "GOOD" }, // not on sale
      { code: "GOOD" },
      [],
      "GOOD",
    ];
    for (const body of attempts) {
      const res = await check(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.deepEqual(res.body, { error: "invalid_discount", message: "This code isn't valid." }, JSON.stringify(body));
    }
    // The valid one still works, to prove the list above failed for the right reasons.
    assert.equal((await check({ productId: "prod_a", code: "GOOD" })).status, 200);
  });

  test("one shop's code does nothing in another shop", async () => {
    db.codes = [codeRow({ shopId: "shop_a", code: "SAVE20" })];
    assert.equal((await check({ productId: "prod_a", code: "SAVE20" })).status, 200);
    assert.equal((await check({ productId: "prod_b", code: "SAVE20" })).status, 400);
  });

  test("two shops may use the same code text, each with its own terms", async () => {
    db.codes = [
      codeRow({ id: "ca", shopId: "shop_a", code: "WELCOME", percentOff: 10 }),
      codeRow({ id: "cb", shopId: "shop_b", code: "WELCOME", percentOff: 50 }),
    ];
    assert.equal((await check({ productId: "prod_a", code: "WELCOME" })).body.finalAmount, "44.10");
    assert.equal((await check({ productId: "prod_b", code: "WELCOME" })).body.finalAmount, "24.50");
  });

  test("guessing is limited: the 21st check from one address in ten minutes is refused", async () => {
    db.codes = [codeRow()];
    const ip = "198.51.100.77";
    for (let i = 0; i < 20; i++) {
      assert.equal((await check({ productId: "prod_a", code: `GUESS${i}` }, ip)).status, 400);
    }
    const limited = await check({ productId: "prod_a", code: "SAVE20" }, ip);
    assert.equal(limited.status, 429, "even the right code is not confirmed once limited");
    assert.equal(limited.body.finalAmount, undefined);
    // Another buyer is unaffected.
    assert.equal((await check({ productId: "prod_a", code: "SAVE20" }, "198.51.100.78")).status, 200);
  });
});

describe("the seller's routes keep shops apart", () => {
  beforeEach(() => {
    db.codes = [
      codeRow({ id: "code_a", shopId: "shop_a", code: "ACODE" }),
      codeRow({ id: "code_b", shopId: "shop_b", code: "BCODE", percentOff: 40 }),
    ];
  });

  test("signed out: 401 on every route, nothing changes", async () => {
    const before = JSON.stringify(db);
    assert.equal((await list("shop-a")).status, 401);
    assert.equal((await create("shop-a", { code: "NEW", percentOff: 10 })).status, 401);
    assert.equal((await toggle("shop-a", "code_a", { active: false })).status, 401);
    assert.equal(JSON.stringify(db), before);
  });

  test("a member sees their own shop's codes and products, and only those", async () => {
    signIn("owner-a@example.com");
    const res = await list("shop-a");
    assert.equal(res.status, 200);
    assert.equal(res.body.canManage, true);
    assert.deepEqual(res.body.codes.map((c: Row) => c.code), ["ACODE"]);
    assert.ok(res.body.products.every((p: Row) => String(p.id).startsWith("prod_a") || p.id === "prod_hidden"));
    assert.ok(!JSON.stringify(res.body).includes("BCODE"));
    assert.ok(!JSON.stringify(res.body).includes("prod_b"));
  });

  test("any member of the shop may manage, not only the owner", async () => {
    signIn("helper-a@example.com");
    assert.equal((await create("shop-a", { code: "helper10", percentOff: 10 })).status, 201);
  });

  test("a member of shop A gets nothing from shop B: no list, no create, no switch", async () => {
    signIn("owner-a@example.com");
    const before = JSON.stringify(db);
    const listed = await list("shop-b");
    assert.equal(listed.status, 403);
    assert.ok(!JSON.stringify(listed.body).includes("BCODE"));
    assert.equal((await create("shop-b", { code: "SNEAK", percentOff: 99 })).status, 403);
    assert.equal((await toggle("shop-b", "code_b", { active: false })).status, 403);
    assert.equal(JSON.stringify(db), before);
  });

  test("shop B's code cannot be switched through shop A's own address", async () => {
    signIn("owner-a@example.com");
    const res = await toggle("shop-a", "code_b", { active: false });
    assert.equal(res.status, 404);
    assert.equal(db.codes.find((c) => c.id === "code_b")?.active, true);
  });

  test("a code cannot be tied to another shop's product", async () => {
    signIn("owner-a@example.com");
    const res = await create("shop-a", { code: "CROSS", percentOff: 10, productId: "prod_b" });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "invalid_product");
    assert.equal(db.codes.length, 2);
  });

  test("creating a code stores it uppercase, for this shop, unused and on", async () => {
    signIn("owner-a@example.com");
    const res = await create("shop-a", { code: " eid-10 ", percentOff: 10, productId: "prod_a", maxUses: 5, shopId: "shop_b", usedCount: 3, active: false });
    assert.equal(res.status, 201);
    const row = db.codes.find((c) => c.code === "EID-10");
    assert.ok(row);
    assert.equal(row.shopId, "shop_a", "the shop comes from the address and the membership check, never the body");
    assert.equal(row.usedCount, 0);
    assert.equal(row.active, true);
    assert.equal(row.productId, "prod_a");
    assert.equal(row.maxUses, 5);
  });

  test("the same code twice in one shop is refused; the same text in another shop is fine", async () => {
    signIn("owner-a@example.com");
    const again = await create("shop-a", { code: "acode", percentOff: 10 });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, "code_exists");
    assert.equal((await create("shop-a", { code: "BCODE", percentOff: 10 })).status, 201);
    assert.equal(db.codes.find((c) => c.id === "code_b")?.percentOff, 40, "shop B's own BCODE is untouched");
  });

  test("a 100% code cannot be created", async () => {
    signIn("owner-a@example.com");
    const res = await create("shop-a", { code: "FREE", percentOff: 100 });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "invalid_percent");
  });

  test("turning a code off stops it working at once; turning it on restores it", async () => {
    signIn("owner-a@example.com");
    assert.equal((await check({ productId: "prod_a", code: "ACODE" })).status, 200);
    assert.equal((await toggle("shop-a", "code_a", { active: false })).status, 200);
    assert.equal((await check({ productId: "prod_a", code: "ACODE" })).status, 400);
    assert.equal((await toggle("shop-a", "code_a", { active: true })).status, 200);
    assert.equal((await check({ productId: "prod_a", code: "ACODE" })).status, 200);
  });

  test("only on/off can change: other fields in the request are ignored", async () => {
    signIn("owner-a@example.com");
    await toggle("shop-a", "code_a", { active: false, percentOff: 99, usedCount: 0, shopId: "shop_b" });
    const row = db.codes.find((c) => c.id === "code_a");
    assert.equal(row?.percentOff, 20);
    assert.equal(row?.shopId, "shop_a");
    assert.equal((await toggle("shop-a", "code_a", { active: "yes" })).status, 400);
  });

  test("an admin may read any shop's codes but change none", async () => {
    signIn("founder@admin.test");
    const before = JSON.stringify(db);
    const res = await list("shop-b");
    assert.equal(res.status, 200);
    assert.equal(res.body.canManage, false);
    assert.deepEqual(res.body.codes.map((c: Row) => c.code), ["BCODE"]);
    assert.equal((await create("shop-b", { code: "ADMIN", percentOff: 10 })).status, 403);
    assert.equal((await toggle("shop-b", "code_b", { active: false })).status, 403);
    assert.equal(JSON.stringify(db), before);
  });
});

describe("what the code does not do", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

  test("no payment company is named in the new customer-facing text", () => {
    for (const file of ["messages/en.json", "messages/ar.json"]) {
      const messages = JSON.parse(read(file)) as Record<string, Record<string, unknown>>;
      const text = JSON.stringify([
        messages.discountCodes,
        Object.fromEntries(Object.entries(messages.checkout).filter(([k]) => k.startsWith("discount"))),
      ]);
      assert.ok(text.length > 200, `${file} has the discount strings`);
      assert.doesNotMatch(text, /geidea|paypal|stripe|visa|mastercard|mada|جيديا|باي ?بال|مدى/i, file);
    }
    assert.doesNotMatch(read("components/checkout/CheckoutPayment.tsx").replace(/PayPalCheckout|paypal[A-Za-z]*|PayPal[A-Za-z]*/g, ""), /geidea/i);
  });

  test("Arabic and English have the same discount strings", () => {
    const en = JSON.parse(read("messages/en.json"));
    const ar = JSON.parse(read("messages/ar.json"));
    const keys = (o: Record<string, unknown>, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]
      );
    assert.deepEqual(keys(ar.discountCodes).sort(), keys(en.discountCodes).sort());
    const discountKeys = (m: Record<string, unknown>) => Object.keys(m).filter((k) => k.startsWith("discount")).sort();
    assert.deepEqual(discountKeys(ar.checkout), discountKeys(en.checkout));
    assert.equal(en.checkout.discountInvalid, "This code isn't valid.");
    assert.equal(ar.checkout.discountInvalid, "هذا الرمز غير صالح.");
  });

  test("the use is counted only inside confirmed-payment code, never in a checkout or preview route", () => {
    const counts = /usedCount:\s*\{\s*increment/;
    assert.match(read("lib/discounts/fulfil.ts"), counts);
    for (const file of [
      "app/api/checkout/route.ts",
      "app/api/paypal/create-order/route.ts",
      "app/api/discount-codes/check/route.ts",
      "lib/discounts/resolve.ts",
      "app/api/shops/[slug]/discount-codes/route.ts",
      "app/api/shops/[slug]/discount-codes/[id]/route.ts",
    ]) {
      const source = read(file);
      assert.doesNotMatch(source, counts, file);
      assert.doesNotMatch(source, /countDiscountUse/, file);
    }
    assert.match(read("app/api/webhooks/geidea/route.ts"), /countDiscountUse\(tx, session\)/);
    assert.match(read("lib/payments/paypal/fulfil.ts"), /countDiscountUse\(tx,/);
  });

  test("the migration only adds: no drop, no rewrite of existing rows", () => {
    const sql = read("prisma/migrations/20261215120000_discount_codes/migration.sql")
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    assert.doesNotMatch(sql, /\bDROP\b|\bDELETE\s+FROM\b|^\s*UPDATE\s|\bTRUNCATE\b|ALTER COLUMN|\bRENAME\b/im);
    assert.match(sql, /CREATE TABLE "DiscountCode"/);
    assert.match(sql, /CREATE UNIQUE INDEX "DiscountCode_shopId_code_key"/);
  });
});
