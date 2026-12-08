/**
 * Customer Service kit launch mail (lib/agents/kit-launch).
 *
 * Behaviour, against a Prisma stand-in and a mocked mailer (Resend is never
 * called):
 * - sends only for agent-kit-customer-service in the founder's own shop;
 * - the same product slug in any other shop sends nothing;
 * - the right slug on a shop whose id is not KIT_LAUNCH_SHOP_ID sends nothing;
 * - KIT_LAUNCH_SHOP_ID unset sends nothing and logs a warning;
 * - a shop with sales switched off sends nothing;
 * - a second approval (an earlier APPROVED row in the history) sends nothing;
 * - outside production it sends nothing and only logs;
 * - one recipient per message, with a pause between messages;
 * - the link is the public product page, not a file or a download route;
 * - a failed message is logged and skipped, never retried.
 */

import { test, describe, before, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

type ProductRow = {
  id: string;
  slug: string;
  isActive: boolean;
  moderationStatus: string;
  fileKey: string | null;
  fileScanStatus: string;
  fileScanKey: string | null;
  shop: { id: string; slug: string; isActive: boolean; salesEnabled: boolean } | null;
};
type Message = { to: string[]; link: { url: string } | null; subject: string; lines: unknown[]; heading: unknown };

const state = {
  products: [] as ProductRow[],
  approvals: new Map<string, number>(),
  waitlist: [] as Array<{ email: string; agentSlug: string }>,
  sent: [] as Message[],
  sendTimes: [] as number[],
  failAt: new Set<number>(),
  sendCalls: 0,
};

const prisma = {
  product: {
    // Read by lib/file-safety at import (SAFE_DELIVERABLE_WHERE); unused here.
    fields: { fileKey: "fileKey" },
    findUnique: async ({ where }: { where: { id: string } }) => state.products.find((p) => p.id === where.id) ?? null,
  },
  moderationEvent: {
    count: async ({ where }: { where: { productId: string; action: string } }) =>
      where.action === "APPROVED" ? state.approvals.get(where.productId) ?? 0 : 0,
  },
  agentWaitlist: {
    findMany: async ({ where }: { where: { agentSlug: string } }) =>
      state.waitlist.filter((row) => row.agentSlug === where.agentSlug).map((row) => ({ email: row.email })),
  },
};

let launch: typeof import("@/lib/agents/kit-launch");
const ORIGINAL_ENV = process.env.VERCEL_ENV;
const ORIGINAL_SHOP_ID = process.env.KIT_LAUNCH_SHOP_ID;
const FOUNDER_SHOP_ID = "shop_founder";
const founderShop = { id: FOUNDER_SHOP_ID, slug: "sahab-store", isActive: true, salesEnabled: true };

before(async () => {
  mock.module("@/lib/prisma", { namedExports: { prisma } });
  mock.module("@/lib/after-response", { namedExports: { runAfterResponse: async (task: () => Promise<unknown>) => task() } });
  mock.module("@/lib/notify", {
    namedExports: {
      sendNotification: async (message: Message) => {
        const index = state.sendCalls;
        state.sendCalls += 1;
        state.sendTimes.push(Date.now());
        if (state.failAt.has(index)) return { ok: false, reason: "provider_error" };
        state.sent.push(message);
        return { ok: true, recipients: message.to.length };
      },
      notifyAdminsProductReadyForReview: async () => [],
    },
  });
  launch = await import("@/lib/agents/kit-launch");
});

after(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = ORIGINAL_ENV;
  if (ORIGINAL_SHOP_ID === undefined) delete process.env.KIT_LAUNCH_SHOP_ID;
  else process.env.KIT_LAUNCH_SHOP_ID = ORIGINAL_SHOP_ID;
});

function kitProduct(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: "prod_kit",
    slug: "agent-kit-customer-service",
    isActive: true,
    moderationStatus: "APPROVED",
    fileKey: "file_1",
    fileScanStatus: "SAFE",
    fileScanKey: "file_1",
    shop: { ...founderShop },
    ...overrides,
  };
}

beforeEach(() => {
  process.env.VERCEL_ENV = "production";
  process.env.KIT_LAUNCH_SHOP_ID = FOUNDER_SHOP_ID;
  state.products = [kitProduct()];
  state.approvals = new Map([["prod_kit", 1]]);
  state.waitlist = [
    { email: "one@example.com", agentSlug: "customer-service" },
    { email: " Two@Example.com ", agentSlug: "customer-service" },
    { email: "two@example.com", agentSlug: "customer-service" },
    { email: "sales-only@example.com", agentSlug: "sales" },
  ];
  state.sent = [];
  state.sendTimes = [];
  state.failAt = new Set();
  state.sendCalls = 0;
});

const run = (productId = "prod_kit", pauseMs = 0) => launch.notifyCustomerServiceKitLaunch({ productId }, { pauseMs });

describe("who can trigger the launch mail", () => {
  test("the shop constant is the founder's own shop", () => {
    assert.equal(launch.KIT_LAUNCH_SHOP_SLUG, "sahab-store");
    assert.equal(launch.CUSTOMER_SERVICE_KIT_PRODUCT_SLUG, "agent-kit-customer-service");
  });

  test("the right slug in the founder's shop mails the customer-service list", async () => {
    const result = await run();
    assert.deepEqual(result, { ok: true, recipients: 2, failed: 0 });
    assert.deepEqual(
      state.sent.map((m) => m.to),
      [["one@example.com"], ["two@example.com"]],
    );
  });

  test("the same product slug in another shop sends nothing", async () => {
    state.products = [kitProduct({ id: "prod_other", shop: { ...founderShop, id: "shop_other", slug: "someone-else" } })];
    state.approvals = new Map([["prod_other", 1]]);
    const result = await run("prod_other");
    assert.deepEqual(result, { ok: false, reason: "wrong_shop" });
    assert.equal(state.sendCalls, 0);
  });

  test("the founder's old slug, now free for others, sends nothing", async () => {
    state.products = [kitProduct({ shop: { ...founderShop, slug: "daad-s-store" } })];
    assert.deepEqual(await run(), { ok: false, reason: "wrong_shop" });
    assert.equal(state.sendCalls, 0);
  });

  test("same slug but a different shop id sends nothing", async () => {
    // Another shop renamed to the founder's slug: right slug, wrong id.
    state.products = [kitProduct({ id: "prod_taken", shop: { ...founderShop, id: "shop_impostor" } })];
    state.approvals = new Map([["prod_taken", 1]]);
    assert.deepEqual(await run("prod_taken"), { ok: false, reason: "wrong_shop" });
    assert.equal(state.sendCalls, 0);
  });

  for (const value of [undefined, "", "   "]) {
    test(`missing env var (KIT_LAUNCH_SHOP_ID=${JSON.stringify(value)}) sends nothing and warns`, async () => {
      if (value === undefined) delete process.env.KIT_LAUNCH_SHOP_ID;
      else process.env.KIT_LAUNCH_SHOP_ID = value;
      const warnings: string[] = [];
      const warn = mock.method(console, "warn", (line: string) => warnings.push(String(line)));
      let result;
      try {
        result = await run();
      } finally {
        warn.mock.restore();
      }
      assert.deepEqual(result, { ok: false, reason: "shop_id_unset" });
      assert.equal(state.sendCalls, 0);
      assert.ok(warnings.some((line) => line.includes("KIT_LAUNCH_SHOP_ID")));
      assert.equal(warnings.some((line) => line.includes("@")), false);
    });
  }

  test("sales off sends nothing", async () => {
    state.products = [kitProduct({ shop: { ...founderShop, salesEnabled: false } })];
    const logs: string[] = [];
    const log = mock.method(console, "log", (line: string) => logs.push(String(line)));
    let result;
    try {
      result = await run();
    } finally {
      log.mock.restore();
    }
    assert.deepEqual(result, { ok: false, reason: "sales_off" });
    assert.equal(state.sendCalls, 0);
    assert.ok(logs.some((line) => line.includes("kit launch skipped: sales not enabled")));
  });

  test("another product in the founder's shop sends nothing", async () => {
    state.products = [kitProduct({ slug: "agent-kit-sales" })];
    assert.deepEqual(await run(), { ok: false, reason: "nothing_to_send" });
    assert.equal(state.sendCalls, 0);
  });

  test("a hidden product, an unsafe file, or a missing product sends nothing", async () => {
    state.products = [kitProduct({ isActive: false })];
    assert.equal((await run()).ok, false);
    state.products = [kitProduct({ fileScanStatus: "PENDING" })];
    assert.deepEqual(await run(), { ok: false, reason: "file_not_ready" });
    state.products = [];
    assert.deepEqual(await run(), { ok: false, reason: "nothing_to_send" });
    assert.equal(state.sendCalls, 0);
  });
});

describe("send once", () => {
  test("a second approval (an earlier APPROVED entry) sends nothing", async () => {
    state.approvals = new Map([["prod_kit", 2]]);
    assert.deepEqual(await run(), { ok: false, reason: "already_launched" });
    assert.equal(state.sendCalls, 0);
  });

  test("no recorded approval at all sends nothing", async () => {
    state.approvals = new Map();
    assert.deepEqual(await run(), { ok: false, reason: "already_launched" });
    assert.equal(state.sendCalls, 0);
  });
});

describe("production only", () => {
  for (const env of ["preview", "development", ""]) {
    test(`VERCEL_ENV=${JSON.stringify(env)} logs and sends nothing`, async () => {
      if (env) process.env.VERCEL_ENV = env;
      else delete process.env.VERCEL_ENV;
      const logs: string[] = [];
      const log = mock.method(console, "log", (line: string) => logs.push(String(line)));
      let result;
      try {
        result = await run();
      } finally {
        log.mock.restore();
      }
      assert.deepEqual(result, {
        ok: true,
        dryRun: true,
        wouldSend: 2,
        productUrl: "https://www.saiflow.io/shop/sahab-store/product/agent-kit-customer-service",
      });
      assert.equal(state.sendCalls, 0);
      assert.ok(logs.some((line) => line.includes("dry_run=true") && line.includes("would_send=2")));
      assert.equal(logs.some((line) => line.includes("@")), false, "no address in the log");
    });
  }
});

describe("the messages", () => {
  test("one recipient per message, and the link is the public product page", async () => {
    await run();
    assert.equal(state.sent.length, 2);
    for (const message of state.sent) {
      assert.equal(message.to.length, 1);
      assert.equal(message.link?.url, "https://www.saiflow.io/shop/sahab-store/product/agent-kit-customer-service");
      assert.equal(/download|\/api\/|kits\/|\.docx|\?t=/i.test(message.link?.url ?? ""), false);
    }
  });

  test("the text states no price, discount or date", async () => {
    await run();
    const text = JSON.stringify(state.sent[0]);
    assert.equal(/\d/.test(text.replace(/https:\/\/[^"]+/g, "")), false, "no numbers outside the link");
    assert.equal(/SAR|ريال|ر\.س|خصم|discount|free|مجان/i.test(text), false);
  });

  test("messages are spaced out", async () => {
    await run("prod_kit", 40);
    assert.equal(state.sendTimes.length, 2);
    assert.ok(state.sendTimes[1] - state.sendTimes[0] >= 35, "pause between messages");
    assert.ok(launch.LAUNCH_SEND_PAUSE_MS >= 500, "default pause keeps under 2 a second");
  });

  test("a failed message is logged without the address, the rest still go, nothing is retried", async () => {
    state.waitlist.push({ email: "three@example.com", agentSlug: "customer-service" });
    state.failAt = new Set([1]);
    const warnings: string[] = [];
    const warn = mock.method(console, "warn", (line: string) => warnings.push(String(line)));
    let result;
    try {
      result = await run();
    } finally {
      warn.mock.restore();
    }
    assert.deepEqual(result, { ok: true, recipients: 2, failed: 1 });
    assert.equal(state.sendCalls, 3, "three addresses, three calls, no retry");
    assert.ok(warnings.some((line) => line.includes("index=1")));
    assert.equal(warnings.some((line) => line.includes("@")), false);
  });
});

describe("no free download is left", () => {
  test("the signed download route and token code are gone", () => {
    assert.equal(existsSync(resolve(ROOT, "app/api/agent-kits")), false);
    const lib = read("lib/agents/kit-launch.ts");
    assert.equal(/signKitDownloadToken|verifyKitDownloadToken|kitDownloadUrl|createHmac/.test(lib), false);
    assert.equal(/kits\/customer-service|\.docx/.test(lib), false);
    assert.equal(read("next.config.ts").includes("agent-kits"), false);
  });

  test("the approval route calls the launch after the seller notice, only on approval", () => {
    const route = read("app/api/admin/moderation/[productId]/route.ts");
    const seller = route.indexOf("notifyProductModerated(");
    const launchCall = route.indexOf("notifyCustomerServiceKitLaunch(");
    assert.ok(seller > 0 && launchCall > seller);
    assert.match(
      route,
      /if \(action === "APPROVED"\) \{\s*await runAfterResponse\(\(\) => notifyCustomerServiceKitLaunch\(\{ productId \}\)\);/,
    );
  });
});
