/**
 * Stream checkout, without Stream.
 *
 * The real checkout, return and webhook handlers run against real Requests,
 * with the real Stream client, gate, verifier and fulfilment modules. The
 * only doubles are Prisma, the env module, email and notify, and global
 * fetch, which is a small fake of Stream's API (docs.streampay.sa: one
 * address for test and live, `x-api-key`, amounts as text, no idempotency
 * keys). A request to any other address throws, so nothing can leave the
 * process, and no real key exists here.
 *
 * Covers: the provider switch, attempt-before-link, one link per browser and
 * product, an Order only after Stream's own invoice says paid (never on a
 * webhook's or a return's word), duplicate deliveries, amount / link /
 * refund mismatches, a wrong kind of key, and Stream being down.
 */

import { test, describe, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";

const KEY = "abc123XY_key-one";
const API = "https://stream-app-service.streampay.sa/api/v2";
const API_KEY = "test-key-not-real";
const API_SECRET = "test-secret-not-real";
const HOOK_SECRET = "test-webhook-secret-not-real";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class FakeDecimal {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

type Row = Record<string, unknown> & { id: string };

const db: { product: Row | null; sessions: Row[]; orders: Row[]; codes: Row[] } = {
  product: null,
  sessions: [],
  orders: [],
  codes: [],
};
const emails: Record<string, unknown>[] = [];
const notifications: Record<string, unknown>[] = [];
const logs: string[] = [];

const state = {
  preLaunch: false,
  liveMode: undefined as string | undefined,
  paymentProvider: "stream" as string | undefined,
  streamEnv: "test" as string | undefined,
  apiKey: API_KEY as string | undefined,
  webhookSecret: HOOK_SECRET as string | undefined,
  siteUrl: "https://saiflow.test" as string | undefined,
};

// ── A fake of Stream's API ────────────────────────────────────────────

interface FakeLink {
  id: string;
  url: string;
  status: string;
  currency: string;
  amount: string;
  body: Record<string, unknown>;
}

const stream = {
  sandbox: true,
  down: false,
  /** When set, every new link claims this amount instead of its product's. */
  linkAmount: null as string | null,
  products: new Map<string, { id: string; amount: string; name: string }>(),
  links: new Map<string, FakeLink>(),
  invoices: new Map<string, Record<string, unknown>>(),
  calls: [] as string[],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function fakeStream(input: unknown, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (!String(input).startsWith(`${API}/`)) throw new Error(`network access is not permitted in tests: ${url.host}`);
  const method = init?.method ?? "GET";
  const path = url.pathname.replace("/api/v2", "");
  stream.calls.push(`${method} ${path}`);
  const headers = new Headers(init?.headers);
  const wantKey = Buffer.from(`${API_KEY}:${API_SECRET}`).toString("base64");
  if (headers.get("x-api-key") !== wantKey) return json(401, { error: { code: "UNAUTHORIZED", message: "no" } });
  if (stream.down) return json(503, { error: { code: "STREAM_ERROR", message: "down" } });
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

  if (method === "GET" && path === "/me") return json(200, { user: {}, organization: { id: "org-1", sandbox: stream.sandbox } });
  if (method === "POST" && path === "/products") {
    const price = ((body.prices as Record<string, unknown>[]) ?? [])[0] ?? {};
    if (!body.name || body.type !== "ONE_OFF" || price.currency !== "SAR" || !/^\d+\.\d\d$/.test(String(price.amount))) {
      return json(422, { error: { code: "INVALID_PARAMETERS", message: "bad product" } });
    }
    const id = randomUUID();
    stream.products.set(id, { id, amount: String(price.amount), name: String(body.name) });
    return json(200, { id, name: body.name, prices: [{ id: randomUUID(), currency: "SAR", amount: price.amount }] });
  }
  if (method === "POST" && path === "/payment_links") {
    const item = ((body.items as Record<string, unknown>[]) ?? [])[0] ?? {};
    const product = stream.products.get(String(item.product_id));
    if (!product) return json(404, { error: { code: "NOT_FOUND", message: "no product" } });
    if (body.max_number_of_payments !== 1 || body.currency !== "SAR" || !body.name) {
      return json(422, { error: { code: "INVALID_PARAMETERS", message: "bad link" } });
    }
    const id = randomUUID();
    const link: FakeLink = {
      id,
      url: `https://checkout.streampay.example/s/${id}`,
      status: "ACTIVE",
      currency: "SAR",
      amount: stream.linkAmount ?? product.amount,
      body,
    };
    stream.links.set(id, link);
    return json(200, { id, url: link.url, status: link.status, currency: link.currency, amount: link.amount });
  }
  const linkMatch = /^\/payment_links\/([^/]+)(\/status)?$/.exec(path);
  if (linkMatch) {
    const link = stream.links.get(linkMatch[1]);
    if (!link) return json(404, { error: { code: "NOT_FOUND", message: "no link" } });
    if (method === "PATCH" && linkMatch[2]) link.status = String(body.status);
    return json(200, { id: link.id, url: link.url, status: link.status, currency: link.currency, amount: link.amount });
  }
  if (method === "GET" && path === "/invoices") {
    const linkId = url.searchParams.get("payment_link_id");
    const data = [...stream.invoices.values()]
      .filter((invoice) => invoice.payment_link_id === linkId)
      .map((invoice) => ({ id: invoice.id, status: invoice.status, payment_link_id: invoice.payment_link_id }));
    return json(200, { data, pagination: { has_next_page: false } });
  }
  const invoiceMatch = /^\/invoices\/([^/]+)$/.exec(path);
  if (method === "GET" && invoiceMatch) {
    const invoice = stream.invoices.get(invoiceMatch[1]);
    return invoice ? json(200, invoice) : json(404, { error: { code: "NOT_FOUND", message: "no invoice" } });
  }
  return json(404, { error: { code: "NOT_FOUND", message: "no route" } });
}

/** What Stream records when a buyer pays a link. */
function pay(linkId: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const link = stream.links.get(linkId);
  assert.ok(link, "the link exists at the fake Stream");
  const id = randomUUID();
  link.status = "COMPLETED";
  const invoice = {
    id,
    payment_link_id: linkId,
    status: "COMPLETED",
    currency: "SAR",
    total_amount: link.amount,
    paid_amount: link.amount,
    remaining_amount: "0.00",
    payments: [{ id: randomUUID(), current_status: "SUCCEEDED", amount_refunded: "0" }],
    ...over,
  };
  stream.invoices.set(id, invoice);
  return invoice;
}

const created = (what: "products" | "payment_links") => stream.calls.filter((c) => c === `POST /${what}`).length;

// ── A fake of Prisma ──────────────────────────────────────────────────

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Record<string, unknown>[]).some((w) => matches(row, w));
    if (v !== null && typeof v === "object" && "not" in (v as object)) return (row[k] ?? null) !== (v as { not: unknown }).not;
    return (row[k] ?? null) === v;
  });
}

function view(row: Row, select?: Record<string, unknown>): Row {
  const order = db.orders.find((o) => o.merchantReferenceId === row.merchantReferenceId);
  const full: Row = { ...row, order: order ? { id: order.id } : null };
  if (!select) return full;
  const out: Row = { id: row.id };
  for (const key of Object.keys(select)) out[key] = full[key] ?? null;
  return out;
}

const fake = {
  product: {
    findUnique: async ({ where }: { where: { id: string } }) => {
      if (!db.product || db.product.id !== where.id) return null;
      return { deliverables: [], hostedAccess: null, deliveryType: "FILE", ...db.product };
    },
    // Read at import time by lib/file-safety's SAFE_DELIVERABLE_WHERE.
    fields: { fileKey: { _toFieldRef: "Product.fileKey" } },
  },
  paymentSession: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      // The unique indexes a checkout can collide on.
      if (
        db.sessions.some(
          (s) =>
            s.merchantReferenceId === data.merchantReferenceId ||
            (data.currentAttemptKey != null && s.currentAttemptKey === data.currentAttemptKey)
        )
      ) {
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      }
      const row: Row = { id: `ps_${db.sessions.length + 1}`, createdAt: new Date(), ...data };
      db.sessions.push(row);
      return { id: row.id };
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const row of db.sessions) {
        if (matches(row, where)) {
          Object.assign(row, data);
          count++;
        }
      }
      return { count };
    },
    findUnique: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const row = db.sessions.find((s) => matches(s, where));
      return row ? view(row, select) : null;
    },
    findFirst: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const row = db.sessions.find((s) => matches(s, where));
      return row ? view(row, select) : null;
    },
  },
  order: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const row = db.orders.find((o) => matches(o, where));
      return row ? { id: row.id } : null;
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (
        db.orders.some(
          (o) =>
            o.merchantReferenceId === data.merchantReferenceId ||
            (o.paymentProvider === data.paymentProvider && o.providerOrderId === data.providerOrderId)
        )
      ) {
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      }
      const row: Row = { id: `ord_${db.orders.length + 1}`, ...data };
      db.orders.push(row);
      return { id: row.id };
    },
  },
  discountCode: {
    findUnique: async ({ where }: { where: { shopId_code: { shopId: string; code: string } } }) => {
      const { shopId, code } = where.shopId_code;
      const row = db.codes.find((c) => c.shopId === shopId && c.code === code);
      return row ? { ...row } : null;
    },
    updateMany: async ({ where, data }: { where: { id: string }; data: { usedCount: { increment: number } } }) => {
      let count = 0;
      for (const row of db.codes) {
        if (row.id === where.id) {
          row.usedCount = (row.usedCount as number) + data.usedCount.increment;
          count++;
        }
      }
      return { count };
    },
  },
  // Transactions run one at a time, and roll back on a throw.
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
    const previous = txQueue;
    let release!: () => void;
    txQueue = new Promise<void>((resolve) => (release = resolve));
    await previous;
    const snapshot = {
      sessions: db.sessions.map((s) => ({ ...s })),
      orders: db.orders.map((o) => ({ ...o })),
      codes: db.codes.map((c) => ({ ...c })),
    };
    try {
      return await fn(fake);
    } catch (error) {
      db.sessions = snapshot.sessions;
      db.orders = snapshot.orders;
      db.codes = snapshot.codes;
      throw error;
    } finally {
      release();
    }
  },
};

let txQueue: Promise<void> = Promise.resolve();

let checkoutPOST: (req: Request) => Promise<Response>;
let geideaPOST: (req: Request) => Promise<Response>;
let returnGET: (req: Request, context: { params: Promise<{ ref: string }> }) => Promise<Response>;
let webhookPOST: (req: Request) => Promise<Response>;
let resetVerifiedStreamMode: () => void;

const ORIGINAL_VERCEL_ENV = process.env.VERCEL_ENV;

before(async () => {
  mock.module("@/lib/prisma", { namedExports: { prisma: fake } });
  mock.module("@/lib/env", {
    namedExports: {
      env: {
        get PRE_LAUNCH_MODE() {
          return state.preLaunch;
        },
        get LIVE_PAYMENTS_MODE() {
          return state.liveMode;
        },
        get PAYMENT_PROVIDER() {
          return state.paymentProvider;
        },
        get STREAM_API_KEY() {
          return state.apiKey;
        },
        STREAM_API_SECRET: API_SECRET,
        get STREAM_ENV() {
          return state.streamEnv;
        },
        get STREAM_WEBHOOK_SECRET() {
          return state.webhookSecret;
        },
        get NEXTAUTH_URL() {
          return state.siteUrl;
        },
        NEXTAUTH_SECRET: "test-secret-for-receipts-only-000000000000",
      },
    },
  });
  mock.module("@/lib/email", {
    namedExports: {
      sendPurchaseEmail: async (args: Record<string, unknown>) => {
        emails.push(args);
      },
    },
  });
  mock.module("@/lib/notify", {
    namedExports: {
      notifySaleFulfilled: async (args: Record<string, unknown>) => {
        notifications.push(args);
      },
      notifyAdminsProductReadyForReview: async () => undefined,
    },
  });
  globalThis.fetch = fakeStream as typeof fetch;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    console[level] = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
  }
  checkoutPOST = (await import("../app/api/checkout/stream/route.ts")).POST as typeof checkoutPOST;
  geideaPOST = (await import("../app/api/checkout/route.ts")).POST as typeof geideaPOST;
  returnGET = (await import("../app/api/stream/return/[ref]/route.ts")).GET as typeof returnGET;
  webhookPOST = (await import("../app/api/webhooks/stream/route.ts")).POST as typeof webhookPOST;
  resetVerifiedStreamMode = (await import("../lib/payments/stream/client.ts")).resetVerifiedStreamMode;
});

function product(over: Record<string, unknown> = {}): Row {
  return {
    id: "prod_1",
    name: "Arabic Templates Pack",
    price: new FakeDecimal("49.00"),
    currency: "SAR",
    slug: "arabic-templates-pack",
    isActive: true,
    moderationStatus: "APPROVED",
    fileUrl: "https://app.ufs.sh/f/abc123XY_key-one",
    fileKey: KEY,
    fileScanStatus: "SAFE",
    fileScanKey: KEY,
    shopId: "shop_1",
    shop: { isActive: true, salesEnabled: true, slug: "my-shop" },
    ...over,
  };
}

beforeEach(() => {
  db.product = product();
  db.sessions = [];
  db.orders = [];
  db.codes = [];
  emails.length = 0;
  notifications.length = 0;
  logs.length = 0;
  state.preLaunch = false;
  state.liveMode = undefined;
  state.paymentProvider = "stream";
  state.streamEnv = "test";
  state.apiKey = API_KEY;
  state.webhookSecret = HOOK_SECRET;
  state.siteUrl = "https://saiflow.test";
  delete process.env.VERCEL_BRANCH_URL;
  delete process.env.VERCEL_URL;
  stream.sandbox = true;
  stream.down = false;
  stream.linkAmount = null;
  stream.products.clear();
  stream.links.clear();
  stream.invoices.clear();
  stream.calls.length = 0;
  if (ORIGINAL_VERCEL_ENV === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = ORIGINAL_VERCEL_ENV;
  resetVerifiedStreamMode();
});

let ip = 0;
function nextIp(): string {
  ip++;
  return `10.88.${(ip >> 8) & 255}.${ip & 255}`;
}

const BUYER = { productId: "prod_1", buyerEmail: "buyer@example.com", buyerName: "Test Buyer" };

/** One browser: it keeps whatever cookie the checkout route hands it. */
function browser() {
  let cookie: string | null = null;
  return {
    async checkout(body: unknown = BUYER, handler: (req: Request) => Promise<Response> = checkoutPOST) {
      const res = await handler(
        new Request("https://saiflow.test/api/checkout/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": nextIp(), ...(cookie ? { cookie } : {}) },
          body: JSON.stringify(body),
        })
      );
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    },
    /** The page's own behaviour: the first request is answered with an identity, the second starts. */
    async start(body: unknown = BUYER) {
      const first = await this.checkout(body);
      return first.status === 428 ? this.checkout(body) : first;
    },
  };
}

async function comeBack(ref: string, query = "") {
  const res = await returnGET(
    new Request(`https://saiflow.test/api/stream/return/${ref}${query}`, { headers: { "x-forwarded-for": nextIp() } }),
    { params: Promise.resolve({ ref }) }
  );
  return { status: res.status, location: res.headers.get("location") };
}

async function webhook(body: unknown, opts: { secret?: string; tamper?: string; header?: string | null } = {}) {
  const raw = JSON.stringify(body);
  const t = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", opts.secret ?? HOOK_SECRET).update(`${t}.${raw}`).digest("hex");
  const header = opts.header === undefined ? `t=${t},v1=${signature}` : opts.header;
  const res = await webhookPOST(
    new Request("https://saiflow.test/api/webhooks/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(header === null ? {} : { "x-webhook-signature": header }) },
      body: raw + (opts.tamper ?? ""),
    })
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function paidEvent(linkId: string, invoiceId: string, type = "PAYMENT_SUCCEEDED") {
  return {
    event_type: type,
    entity_type: "PAYMENT",
    entity_id: randomUUID(),
    status: "SUCCEEDED",
    data: { invoice: { id: invoiceId }, payment: { id: randomUUID() }, payment_link: { id: linkId }, metadata: {} },
    event_idempotency_id: randomUUID(),
  };
}

/** A started attempt: its row and its link at the fake Stream. */
async function started(b = browser()) {
  const res = await b.start();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const session = db.sessions[db.sessions.length - 1];
  const link = stream.links.get(String(session.providerSessionId));
  assert.ok(link);
  return { browser: b, session, link, url: String(res.body.url) };
}

describe("the provider switch", () => {
  test("Stream's route refuses unless PAYMENT_PROVIDER is stream", async () => {
    state.paymentProvider = undefined;
    const res = await browser().start();
    assert.equal(res.status, 503);
    assert.equal(res.body.error, "payment_unavailable");
    assert.equal(db.sessions.length, 0);
    assert.equal(stream.calls.length, 0);
  });

  test("a test key is never used by the production deployment", async () => {
    process.env.VERCEL_ENV = "production";
    const res = await browser().start();
    assert.equal(res.status, 503);
    assert.equal(db.sessions.length, 0);
    assert.equal(stream.calls.length, 0);
  });

  test("a live key is never used outside the production deployment", async () => {
    state.streamEnv = "production";
    state.liveMode = "public";
    process.env.VERCEL_ENV = "preview";
    const res = await browser().start();
    assert.equal(res.status, 503);
    assert.equal(stream.calls.length, 0);
  });

  test("Stream unconfigured refuses, and so does pre-launch", async () => {
    state.apiKey = undefined;
    assert.equal((await browser().start()).status, 503);
    state.apiKey = API_KEY;
    state.preLaunch = true;
    const res = await browser().start();
    assert.equal(res.status, 503);
    assert.equal(res.body.error, "pre_launch");
    assert.equal(stream.calls.length, 0);
  });

  test("while Stream is active the Geidea route starts nothing", async () => {
    const res = await browser().checkout(BUYER, geideaPOST);
    assert.equal(res.status, 503);
    assert.equal(res.body.error, "payment_unavailable");
    assert.equal(db.sessions.length, 0);
  });
});

describe("starting a Stream checkout", () => {
  test("a browser without an identity is given one and nothing else", async () => {
    const res = await browser().checkout();
    assert.equal(res.status, 428);
    assert.equal(res.body.error, "identity_required");
    assert.equal(db.sessions.length, 0);
    assert.equal(stream.calls.length, 0);
  });

  test("the attempt is recorded, then one product and one single-payment link are made", async () => {
    const { session, link, url } = await started();
    assert.equal(url, link.url);
    assert.equal(session.provider, "STREAM");
    assert.equal(session.environment, "TEST");
    assert.equal(session.status, "SESSION_CREATED");
    assert.equal(String(session.amount), "49.00");
    assert.equal(session.currency, "SAR");
    assert.equal(session.buyerEmail, "buyer@example.com");
    assert.equal(session.founderTest, false);
    assert.match(String(session.merchantReferenceId), UUID);
    assert.match(String(session.currentAttemptKey), /^stream:[0-9a-f]{64}:prod_1$/);

    assert.deepEqual(stream.calls, ["GET /me", "POST /products", "POST /payment_links"]);
    assert.equal([...stream.products.values()][0].amount, "49.00");
    assert.equal(link.body.max_number_of_payments, 1);
    assert.equal(link.body.currency, "SAR");
    assert.equal(link.body.success_redirect_url, `https://saiflow.test/api/stream/return/${session.merchantReferenceId}`);
    assert.equal(link.body.failure_redirect_url, "https://saiflow.test/checkout/my-shop/arabic-templates-pack");
    assert.equal(db.orders.length, 0);
  });

  test("an amount in the request is ignored: the product row decides", async () => {
    const res = await browser().start({ ...BUYER, amount: "0.01", price: "0.01" });
    assert.equal(res.status, 200);
    assert.equal(String(db.sessions[0].amount), "49.00");
    assert.equal([...stream.products.values()][0].amount, "49.00");
  });

  test("the same browser asking again gets the same link, never a second one", async () => {
    const first = await started();
    const again = await first.browser.start();
    assert.equal(again.status, 200);
    assert.equal(again.body.url, first.url);
    assert.equal(db.sessions.length, 1);
    assert.equal(created("products"), 1);
    assert.equal(created("payment_links"), 1);
  });

  test("an unsellable product starts nothing", async () => {
    db.product = product({ moderationStatus: "PENDING" });
    assert.equal((await browser().start()).status, 400);
    db.product = product({ fileScanStatus: "PENDING" });
    const res = await browser().start();
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "file_not_ready");
    assert.equal(db.sessions.length, 0);
    assert.equal(stream.calls.length, 0);
  });

  test("a key of the wrong kind starts nothing", async () => {
    stream.sandbox = false; // STREAM_ENV says test, Stream says this key is live.
    const res = await browser().start();
    assert.equal(res.status, 503);
    assert.equal(db.sessions.length, 0);
    assert.deepEqual(stream.calls, ["GET /me"]);
  });

  test("Stream being down closes the attempt and is not retried", async () => {
    const b = browser();
    await b.checkout(); // identity
    resetVerifiedStreamMode();
    await started(); // another browser, so the key's kind is already confirmed
    stream.calls.length = 0;
    stream.down = true;
    const res = await b.checkout();
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "payment_unavailable");
    assert.deepEqual(stream.calls, ["POST /products"]);
    const failed = db.sessions[db.sessions.length - 1];
    assert.equal(failed.status, "FAILED");
    assert.equal(failed.currentAttemptKey, null);
    assert.equal(failed.providerSessionId ?? null, null);

    // The buyer's next try starts clean.
    stream.down = false;
    const next = await b.checkout();
    assert.equal(next.status, 200);
  });

  test("a link that does not state the attempt's amount is switched off and never handed out", async () => {
    stream.linkAmount = "56.35"; // as if tax were added on top
    const res = await browser().start();
    assert.equal(res.status, 502);
    assert.equal(res.body.url, undefined);
    assert.equal(db.sessions[0].status, "FAILED");
    assert.equal([...stream.links.values()][0].status, "INACTIVE");
  });
});

describe("where Stream sends the buyer back to", () => {
  test("a Preview with no site address uses Vercel's own address for the branch", async () => {
    state.siteUrl = undefined;
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_BRANCH_URL = "my-app-git-feat-stream-payments-team.vercel.app";
    process.env.VERCEL_URL = "my-app-abc123-team.vercel.app";
    const { session, link } = await started();
    const ref = session.merchantReferenceId;
    assert.equal(link.body.success_redirect_url, `https://my-app-git-feat-stream-payments-team.vercel.app/api/stream/return/${ref}`);
    assert.equal(link.body.failure_redirect_url, "https://my-app-git-feat-stream-payments-team.vercel.app/checkout/my-shop/arabic-templates-pack");
  });

  test("without a branch address, the deployment's own", async () => {
    state.siteUrl = undefined;
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_URL = "my-app-abc123-team.vercel.app";
    const { session, link } = await started();
    assert.equal(link.body.success_redirect_url, `https://my-app-abc123-team.vercel.app/api/stream/return/${session.merchantReferenceId}`);
  });

  test("a site address that is set always wins", async () => {
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_URL = "my-app-abc123-team.vercel.app";
    const { session, link } = await started();
    assert.equal(link.body.success_redirect_url, `https://saiflow.test/api/stream/return/${session.merchantReferenceId}`);
  });

  test("anything that is not a Vercel address, or not a Preview, starts nothing", async () => {
    state.siteUrl = undefined;
    process.env.VERCEL_ENV = "preview";
    for (const host of ["evil.example", "x.vercel.app.evil.example", "my-app.vercel.app/path", "https://my-app.vercel.app", "MY-APP.vercel.app", ""]) {
      process.env.VERCEL_URL = host;
      const res = await browser().start();
      assert.equal(res.status, 503, host);
    }
    delete process.env.VERCEL_ENV;
    process.env.VERCEL_URL = "my-app-abc123-team.vercel.app";
    assert.equal((await browser().start()).status, 503);
    assert.equal(db.sessions.length, 0);
    assert.equal(created("payment_links"), 0);
  });

  test("the return itself never redirects off the site", async () => {
    const res = await comeBack("not-a-reference");
    assert.equal(res.status, 303);
    assert.equal(res.location, "https://saiflow.test/");
  });
});

describe("an Order only after Stream's own invoice says paid", () => {
  test("coming back without paying makes no Order", async () => {
    const { session } = await started();
    const ref = String(session.merchantReferenceId);
    const res = await comeBack(ref, "?status=failed&message=DECLINED");
    assert.equal(res.status, 303);
    assert.equal(res.location, `https://saiflow.test/success?ref=${ref}`);
    assert.equal(db.orders.length, 0);
    assert.equal(session.status, "SESSION_CREATED");
  });

  test("a return that claims to be paid, with an invented invoice, makes no Order", async () => {
    const { session } = await started();
    const res = await comeBack(String(session.merchantReferenceId), `?status=failed&invoice_id=${randomUUID()}`);
    assert.equal(res.status, 303);
    assert.equal(db.orders.length, 0);
  });

  test("a paid link becomes one Order on return, built from the attempt", async () => {
    const { session, link } = await started();
    const invoice = pay(link.id);
    const ref = String(session.merchantReferenceId);
    const res = await comeBack(ref, `?status=paid&invoice_id=${invoice.id}`);
    assert.equal(res.location, `https://saiflow.test/success?ref=${ref}`);

    assert.equal(db.orders.length, 1);
    const order = db.orders[0];
    assert.equal(order.paymentProvider, "STREAM");
    assert.equal(order.providerOrderId, invoice.id);
    assert.equal(order.merchantReferenceId, ref);
    assert.equal(order.paymentEnvironment, "TEST");
    assert.equal(String(order.price), "49.00");
    assert.equal(order.currency, "SAR");
    assert.equal(order.customerEmail, "buyer@example.com");
    assert.equal(order.customerName, "Test Buyer");
    assert.equal(order.founderTest, false);
    assert.equal(order.grossAmount, "49.00");
    assert.equal(order.platformFeeAmount, "3.43");
    assert.equal(order.sellerNetAmount, "45.57");
    assert.equal(session.status, "PAID");
    assert.equal(session.providerOrderId, invoice.id);
    assert.equal(emails.length, 1);
    assert.equal(notifications.length, 1);
  });

  test("the return works without any hint: Stream's own list for the link is read", async () => {
    const { session, link } = await started();
    pay(link.id);
    await comeBack(String(session.merchantReferenceId));
    assert.equal(db.orders.length, 1);
  });

  test("webhook, return and a second webhook make exactly one Order and one receipt", async () => {
    const { session, link } = await started();
    const invoice = pay(link.id);
    const event = paidEvent(link.id, String(invoice.id));
    const first = await webhook(event);
    assert.equal(first.status, 200);
    assert.equal(first.body.outcome, "fulfilled");
    const second = await webhook(paidEvent(link.id, String(invoice.id), "INVOICE_COMPLETED"));
    assert.equal(second.status, 200);
    assert.equal(second.body.outcome, "already_fulfilled");
    await comeBack(String(session.merchantReferenceId), `?invoice_id=${invoice.id}`);
    assert.equal(db.orders.length, 1);
    assert.equal(emails.length, 1);
    assert.equal(notifications.length, 1);
  });

  test("two deliveries at the same moment make one Order", async () => {
    const { link } = await started();
    const invoice = pay(link.id);
    const results = await Promise.all([
      webhook(paidEvent(link.id, String(invoice.id))),
      webhook(paidEvent(link.id, String(invoice.id))),
    ]);
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    assert.equal(db.orders.length, 1);
    assert.equal(emails.length, 1);
  });

  test("the buyer pressing pay again after paying is sent to the status page, not charged twice", async () => {
    const { browser: b, session, link } = await started();
    pay(link.id);
    const again = await b.start();
    assert.equal(again.status, 409);
    assert.equal(again.body.error, "already_paid");
    assert.equal(again.body.statusPath, `/success?ref=${session.merchantReferenceId}`);
    assert.equal(db.orders.length, 1);
    assert.equal(created("payment_links"), 1);
  });
});

describe("a webhook is never evidence", () => {
  test("an unsigned, wrongly signed or altered webhook is refused before anything is read", async () => {
    const { link } = await started();
    const invoice = pay(link.id);
    stream.calls.length = 0;
    const event = paidEvent(link.id, String(invoice.id));
    assert.equal((await webhook(event, { header: null })).status, 401);
    assert.equal((await webhook(event, { secret: "another-secret" })).status, 401);
    assert.equal((await webhook(event, { tamper: " " })).status, 401);
    assert.equal((await webhook(event, { header: "t=1,v1=zz" })).status, 401);
    assert.equal(db.orders.length, 0);
    assert.equal(stream.calls.length, 0);
  });

  test("a correctly signed event that says paid, for a link nobody paid, makes no Order", async () => {
    const { link, session } = await started();
    const res = await webhook(paidEvent(link.id, randomUUID()));
    assert.equal(res.status, 200);
    assert.equal(res.body.outcome, "unpaid");
    assert.equal(db.orders.length, 0);
    assert.equal(session.status, "SESSION_CREATED");
  });

  for (const [name, over] of [
    ["a smaller amount", { total_amount: "1.00", paid_amount: "1.00" }],
    ["a part payment", { paid_amount: "10.00", remaining_amount: "39.00" }],
    ["another currency", { currency: "USD" }],
    ["an invoice that is not completed", { status: "SENT" }],
    ["a refunded payment", { payments: [{ id: "p", current_status: "REFUNDED", amount_refunded: "49.00" }] }],
    ["a part refund", { payments: [{ id: "p", current_status: "SUCCEEDED", amount_refunded: "5.00" }] }],
    ["an invoice with no payments list", { payments: undefined }],
  ] as const) {
    test(`${name} makes no Order`, async () => {
      const { link, session } = await started();
      const invoice = pay(link.id, over as Record<string, unknown>);
      const res = await webhook(paidEvent(link.id, String(invoice.id)));
      assert.equal(res.status, 200);
      assert.equal(db.orders.length, 0);
      await comeBack(String(session.merchantReferenceId), `?status=failed&invoice_id=${invoice.id}`);
      assert.equal(db.orders.length, 0);
      assert.equal(emails.length, 0);
    });
  }

  test("a paid invoice for another link cannot pay this attempt", async () => {
    const mine = await started();
    const other = await started();
    const invoice = pay(other.link.id);
    // The event names my link but the other attempt's invoice.
    const res = await webhook(paidEvent(mine.link.id, String(invoice.id)));
    assert.equal(res.body.outcome, "unpaid");
    assert.equal(db.orders.length, 0);
    assert.equal(mine.session.status, "SESSION_CREATED");
  });

  test("an event for a link SaiFlow never made is ignored", async () => {
    const res = await webhook(paidEvent(randomUUID(), randomUUID()));
    assert.equal(res.status, 200);
    assert.equal(res.body.outcome, "ignored");
  });

  test("Stream being unreachable answers 500 so the event is sent again", async () => {
    const { link } = await started();
    const invoice = pay(link.id);
    stream.down = true;
    const res = await webhook(paidEvent(link.id, String(invoice.id)));
    assert.equal(res.status, 500);
    assert.equal(db.orders.length, 0);
    stream.down = false;
    assert.equal((await webhook(paidEvent(link.id, String(invoice.id)))).body.outcome, "fulfilled");
  });

  test("without a webhook secret the route answers 503 and reads nothing", async () => {
    state.webhookSecret = undefined;
    const res = await webhook(paidEvent(randomUUID(), randomUUID()));
    assert.equal(res.status, 503);
  });
});

describe("one payable link per browser and product", () => {
  test("a link that ran out unpaid is switched off before a new one is made", async () => {
    const first = await started();
    first.session.expiresAt = new Date(Date.now() - 60_000);
    const res = await first.browser.start();
    assert.equal(res.status, 200);
    assert.notEqual(res.body.url, first.url);
    assert.equal(first.link.status, "INACTIVE");
    assert.equal(first.session.status, "CANCELLED");
    assert.equal(first.session.currentAttemptKey, null);
    assert.equal(db.sessions.length, 2);
    assert.equal(db.orders.length, 0);
  });

  test("a link that ran out but WAS paid becomes its Order, and no new link is made", async () => {
    const first = await started();
    pay(first.link.id);
    first.session.expiresAt = new Date(Date.now() - 60_000);
    const res = await first.browser.start();
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "already_paid");
    assert.equal(db.orders.length, 1);
    assert.equal(db.sessions.length, 1);
  });

  test("a late payment on a replaced attempt is still honoured", async () => {
    const first = await started();
    first.session.expiresAt = new Date(Date.now() - 60_000);
    await first.browser.start();
    // The payment was already in flight when the link was switched off.
    const invoice = pay(first.link.id);
    const res = await webhook(paidEvent(first.link.id, String(invoice.id)));
    assert.equal(res.body.outcome, "fulfilled");
    assert.equal(db.orders.length, 1);
    assert.equal(db.orders[0].merchantReferenceId, first.session.merchantReferenceId);
  });

  test("if Stream cannot be asked, the old attempt stays and nothing new starts", async () => {
    const first = await started();
    first.session.expiresAt = new Date(Date.now() - 60_000);
    stream.down = true;
    const res = await first.browser.start();
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "attempt_open");
    assert.equal(db.sessions.length, 1);
    assert.equal(first.session.currentAttemptKey !== null, true);
  });

  test("a discount code changes the amount: the old link is switched off, the new one is cheaper", async () => {
    db.codes = [
      { id: "code_1", shopId: "shop_1", code: "SAVE20", percentOff: 20, productId: null, maxUses: null, usedCount: 0, expiresAt: null, active: true },
    ];
    const first = await started();
    const res = await first.browser.start({ ...BUYER, discountCode: "save20" });
    assert.equal(res.status, 200);
    assert.equal(first.link.status, "INACTIVE");
    const second = db.sessions[1];
    assert.equal(String(second.amount), "39.20");
    assert.equal(second.discountCodeId, "code_1");
    const link = stream.links.get(String(second.providerSessionId));
    assert.equal(link?.amount, "39.20");

    // The use is counted only when the payment is confirmed.
    assert.equal(db.codes[0].usedCount, 0);
    const invoice = pay(String(second.providerSessionId));
    await webhook(paidEvent(String(second.providerSessionId), String(invoice.id)));
    assert.equal(db.codes[0].usedCount, 1);
    assert.equal(String(db.orders[0].price), "39.20");
  });

  test("an invalid code starts nothing", async () => {
    const res = await browser().start({ ...BUYER, discountCode: "nope" });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "invalid_discount");
    assert.equal(db.sessions.length, 0);
  });
});

describe("no secret reaches a log or a response", () => {
  test("the key, the secrets and the full reference never appear in logs", async () => {
    const { session, link } = await started();
    const invoice = pay(link.id);
    await webhook(paidEvent(link.id, String(invoice.id)), { secret: "wrong" });
    await webhook(paidEvent(link.id, String(invoice.id)));
    const all = logs.join("\n");
    assert.ok(all.includes("[Stream"));
    assert.ok(!all.includes(API_KEY));
    assert.ok(!all.includes(API_SECRET));
    assert.ok(!all.includes(HOOK_SECRET));
    assert.ok(!all.includes(Buffer.from(`${API_KEY}:${API_SECRET}`).toString("base64")));
    assert.ok(!all.includes(String(session.merchantReferenceId)));
  });
});
