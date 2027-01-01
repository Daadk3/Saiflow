/**
 * Stream's small decisions, one at a time: money text, the paid verdict, the
 * webhook signature, which provider is active, what happens to an attempt
 * that already exists, and what the pay button does with the server's reply.
 * No network and no database. The routes themselves are exercised end to end
 * in tests/stream-checkout.test.ts.
 */

import { test, describe, mock, before } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const LINK = "11111111-1111-4111-8111-111111111111";
const INVOICE = "22222222-2222-4222-8222-222222222222";
const REF = "33333333-3333-4333-8333-333333333333";

const envState: Record<string, unknown> = {};

type Verify = typeof import("../lib/payments/stream/verify.ts");
type Attempt = typeof import("../lib/payments/stream/attempt.ts");
type Provider = typeof import("../lib/payments/provider.ts");
type Config = typeof import("../lib/payments/stream/config.ts");
type Start = typeof import("../lib/checkout/stream-start.ts");

let verify: Verify;
let attempt: Attempt;
let provider: Provider;
let config: Config;
let start: Start;

before(async () => {
  mock.module("@/lib/env", { namedExports: { env: envState } });
  verify = await import("../lib/payments/stream/verify.ts");
  attempt = await import("../lib/payments/stream/attempt.ts");
  provider = await import("../lib/payments/provider.ts");
  config = await import("../lib/payments/stream/config.ts");
  start = await import("../lib/checkout/stream-start.ts");
});

function setEnv(values: Record<string, unknown>) {
  for (const key of Object.keys(envState)) delete envState[key];
  Object.assign(envState, values);
}

describe("money text", () => {
  test("riyals as text become whole halalas", () => {
    assert.equal(verify.halalas("49.00"), 4900);
    assert.equal(verify.halalas("49"), 4900);
    assert.equal(verify.halalas("49.5"), 4950);
    assert.equal(verify.halalas("0.01"), 1);
    assert.equal(verify.halalas("39.2000"), 3920);
    assert.equal(verify.halalas(49), 4900);
    assert.equal(verify.halalas(" 49.00 "), 4900);
  });

  test("anything that is not a plain amount is NaN, never zero", () => {
    for (const bad of [undefined, null, "", "abc", "-1", "1e3", "49.001", "4,900", "49.00 SAR", {}, []]) {
      assert.ok(Number.isNaN(verify.halalas(bad)), `expected NaN for ${JSON.stringify(bad)}`);
    }
  });
});

describe("the paid verdict", () => {
  const expected = { linkId: LINK, amountSar: "49.00" };
  const paid = () => ({
    id: INVOICE,
    status: "COMPLETED",
    currency: "SAR",
    paymentLinkId: LINK,
    totalAmount: "49.00",
    paidAmount: "49.00",
    remainingAmount: "0.00",
    payments: [{ currentStatus: "SUCCEEDED", amountRefunded: "0" }],
  });

  test("a completed, fully paid SAR invoice for this link is paid", () => {
    assert.deepEqual(verify.paidVerdict(paid(), expected), { kind: "paid" });
    assert.deepEqual(verify.paidVerdict({ ...paid(), totalAmount: "49", paidAmount: "49", remainingAmount: "0" }, expected), { kind: "paid" });
    assert.deepEqual(verify.paidVerdict({ ...paid(), paymentLinkId: LINK.toUpperCase() }, expected), { kind: "paid" });
  });

  test("every single thing that is off makes it unpaid", () => {
    const cases: [string, Record<string, unknown>][] = [
      ["status", { status: "SENT" }],
      ["status", { status: "completed" }],
      ["currency", { currency: "USD" }],
      ["link", { paymentLinkId: INVOICE }],
      ["link", { paymentLinkId: null }],
      ["total_amount", { totalAmount: "48.99" }],
      ["total_amount", { totalAmount: null }],
      ["paid_amount", { paidAmount: "10.00" }],
      ["paid_amount", { paidAmount: null }],
      ["remaining_amount", { remainingAmount: "0.01" }],
      ["remaining_amount", { remainingAmount: null }],
      ["refunded", { payments: [{ currentStatus: "REFUNDED", amountRefunded: "49.00" }] }],
      ["refunded", { payments: [{ currentStatus: "PARTIALLY_REFUNDED", amountRefunded: null }] }],
      ["refunded", { payments: [{ currentStatus: "SUCCEEDED", amountRefunded: "5.00" }] }],
      ["refunded", { payments: [{ currentStatus: "SUCCEEDED", amountRefunded: "not-a-number" }] }],
    ];
    for (const [reason, over] of cases) {
      const verdict = verify.paidVerdict({ ...paid(), ...over } as ReturnType<typeof paid>, expected);
      assert.deepEqual(verdict, { kind: "unpaid", reason }, JSON.stringify(over));
    }
  });

  test("no invoice, or an attempt without a real amount, is unpaid", () => {
    assert.equal(verify.paidVerdict(null, expected).kind, "unpaid");
    assert.equal(verify.paidVerdict(paid(), { linkId: LINK, amountSar: "0.00" }).kind, "unpaid");
    assert.equal(verify.paidVerdict(paid(), { linkId: LINK, amountSar: "" }).kind, "unpaid");
  });
});

describe("the webhook signature", () => {
  const secret = "hook-secret-for-tests";
  const body = JSON.stringify({ event_type: "PAYMENT_SUCCEEDED" });
  const sign = (t: string, raw = body, key = secret) => createHmac("sha256", key).update(`${t}.${raw}`).digest("hex");

  test("Stream's documented format verifies", () => {
    assert.equal(verify.signatureOk(secret, body, `t=1735725600,v1=${sign("1735725600")}`), true);
    assert.equal(verify.signatureOk(secret, body, `v1=${sign("1735725600").toUpperCase()}, t=1735725600`), true);
  });

  test("anything else does not", () => {
    const good = sign("1735725600");
    assert.equal(verify.signatureOk(secret, body, null), false);
    assert.equal(verify.signatureOk(secret, body, ""), false);
    assert.equal(verify.signatureOk(secret, body, good), false);
    assert.equal(verify.signatureOk(secret, body, `t=1735725600`), false);
    assert.equal(verify.signatureOk(secret, body, `t=1735725601,v1=${good}`), false);
    assert.equal(verify.signatureOk(secret, `${body} `, `t=1735725600,v1=${good}`), false);
    assert.equal(verify.signatureOk("another", body, `t=1735725600,v1=${good}`), false);
    assert.equal(verify.signatureOk("", body, `t=1735725600,v1=${sign("1735725600", body, "")}`), false);
    assert.equal(verify.signatureOk(secret, body, `t=abc,v1=${good}`), false);
    assert.equal(verify.signatureOk(secret, body, `t=1735725600,v1=${good.slice(0, 40)}`), false);
    assert.equal(verify.signatureOk(secret, body, `t=1735725600,v1=${"z".repeat(64)}`), false);
    assert.equal(verify.signatureOk(secret, body, `t=1735725600,v1=${good}${",x=1".repeat(200)}`), false);
  });
});

describe("reading a webhook body", () => {
  test("the link and the invoice are read as hints", () => {
    const event = verify.decodeStreamEvent({
      event_type: "PAYMENT_SUCCEEDED",
      entity_type: "PAYMENT",
      entity_id: REF,
      data: { invoice: { id: INVOICE }, payment_link: { id: LINK } },
    });
    assert.deepEqual(event, { eventType: "PAYMENT_SUCCEEDED", linkId: LINK, invoiceId: INVOICE });
  });

  test("an invoice event names its invoice as the entity", () => {
    const event = verify.decodeStreamEvent({ event_type: "INVOICE_COMPLETED", entity_type: "INVOICE", entity_id: INVOICE, data: {} });
    assert.deepEqual(event, { eventType: "INVOICE_COMPLETED", linkId: null, invoiceId: INVOICE });
  });

  test("ids that are not ids are dropped, and the event name is made safe to log", () => {
    const event = verify.decodeStreamEvent({
      event_type: "PAYMENT_SUCCEEDED\n[forged log line] 123",
      data: { invoice: { id: "../../etc" }, payment_link: { id: 5 } },
    });
    assert.deepEqual(event, { eventType: "PAYMENT_SUCCEEDEDforgedlogline", linkId: null, invoiceId: null });
  });

  test("a body that is not an event is null", () => {
    for (const bad of [null, "text", 5, [], {}, { event_type: 5 }, { event_type: "123" }]) {
      assert.equal(verify.decodeStreamEvent(bad), null);
    }
  });
});

describe("which provider takes card payments", () => {
  test("Geidea unless Stream is asked for, configured, and not a test key on production", () => {
    const r = (requested: unknown, streamEnv: "test" | "production" | null, vercelEnv?: string) =>
      provider.resolveCardProvider({ requested, streamEnv, vercelEnv });
    assert.equal(r(undefined, "test", "preview"), "geidea");
    assert.equal(r("", "test", "preview"), "geidea");
    assert.equal(r("geidea", "test", "preview"), "geidea");
    assert.equal(r("streams", "test", "preview"), "geidea");
    assert.equal(r("stream", null, "preview"), "geidea");
    assert.equal(r("stream", "test", "production"), "geidea");
    assert.equal(r("stream", "test", "preview"), "stream");
    assert.equal(r("stream", "test", "development"), "stream");
    assert.equal(r("stream", "test", undefined), "stream");
    assert.equal(r(" Stream ", "test", "preview"), "stream");
    assert.equal(r("stream", "production", "production"), "stream");
  });

  test("the environment is read the same way", () => {
    const VERCEL_ENV = process.env.VERCEL_ENV;
    try {
      process.env.VERCEL_ENV = "preview";
      setEnv({});
      assert.equal(provider.cardProvider(), "geidea");
      setEnv({ PAYMENT_PROVIDER: "stream" });
      assert.equal(provider.cardProvider(), "geidea", "asked for but not configured");
      setEnv({ PAYMENT_PROVIDER: "stream", STREAM_API_KEY: "k", STREAM_API_SECRET: "s", STREAM_ENV: "test" });
      assert.equal(provider.cardProvider(), "stream");
      setEnv({ STREAM_API_KEY: "k", STREAM_API_SECRET: "s", STREAM_ENV: "test" });
      assert.equal(provider.cardProvider(), "geidea", "configured but not asked for");
      process.env.VERCEL_ENV = "production";
      setEnv({ PAYMENT_PROVIDER: "stream", STREAM_API_KEY: "k", STREAM_API_SECRET: "s", STREAM_ENV: "test" });
      assert.equal(provider.cardProvider(), "geidea", "a test key on production");
    } finally {
      if (VERCEL_ENV === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = VERCEL_ENV;
      setEnv({});
    }
  });
});

describe("Stream configuration", () => {
  test("STREAM_ENV is exactly test or production", () => {
    assert.equal(config.parseStreamEnv("test"), "test");
    assert.equal(config.parseStreamEnv(" Production "), "production");
    for (const bad of [undefined, null, "", "live", "sandbox", "prod", 1, true]) assert.equal(config.parseStreamEnv(bad), null);
  });

  test("missing any of key, secret or STREAM_ENV means not configured", () => {
    const full = { STREAM_API_KEY: "k", STREAM_API_SECRET: "s", STREAM_ENV: "test" };
    setEnv(full);
    assert.deepEqual(config.streamConfig(), { apiKey: "k", apiSecret: "s", env: "test", webhookSecret: null });
    setEnv({ ...full, STREAM_WEBHOOK_SECRET: " w " });
    assert.equal(config.streamConfig()?.webhookSecret, "w");
    for (const missing of Object.keys(full)) {
      setEnv({ ...full, [missing]: "  " });
      assert.equal(config.streamConfig(), null, missing);
      assert.equal(config.isStreamConfigured(), false);
    }
    setEnv({ ...full, STREAM_ENV: "live" });
    assert.equal(config.streamConfig(), null);
    setEnv({});
  });

  test("the API address is fixed and is Stream's", () => {
    assert.equal(config.STREAM_API_BASE, "https://stream-app-service.streampay.sa/api/v2");
  });
});

describe("an attempt that already exists", () => {
  const HASH = "a".repeat(64);
  const now = new Date("2027-01-01T12:00:00Z");
  const expected = { tokenHash: HASH, productId: "prod_1", environment: "TEST" as const, amount: "49.00", currency: "SAR", discountCodeId: null };
  const row = (over: Record<string, unknown> = {}) => ({
    clientTokenHash: HASH,
    productId: "prod_1",
    provider: "STREAM",
    environment: "TEST",
    amount: "49.00",
    currency: "SAR",
    status: "SESSION_CREATED",
    providerSessionId: LINK as string | null,
    expiresAt: new Date(now.getTime() + 20 * 60 * 1000) as Date | null,
    createdAt: new Date(now.getTime() - 10 * 60 * 1000),
    order: null as { id: string } | null,
    discountCodeId: null as string | null,
    ...over,
  });
  const decide = (over: Record<string, unknown> = {}, want: Record<string, unknown> = {}) =>
    attempt.decideStream(row(over), { ...expected, ...want }, now);

  test("same terms with time left: the same link", () => {
    assert.deepEqual(decide(), { kind: "resume", linkId: LINK });
  });

  test("an Order wins over everything; PAID without one is confirming", () => {
    assert.deepEqual(decide({ order: { id: "ord_1" }, status: "CANCELLED" }), { kind: "paid" });
    assert.deepEqual(decide({ status: "PAID" }), { kind: "confirming" });
  });

  test("a link about to run out, or run out, is settled, never handed out", () => {
    assert.deepEqual(decide({ expiresAt: new Date(now.getTime() + 60 * 1000) }), { kind: "settle", linkId: LINK });
    assert.deepEqual(decide({ expiresAt: new Date(now.getTime() - 1) }), { kind: "settle", linkId: LINK });
    assert.deepEqual(decide({ expiresAt: null }), { kind: "settle", linkId: LINK });
  });

  test("changed terms are settled first", () => {
    assert.deepEqual(decide({}, { amount: "39.20", discountCodeId: "code_1" }), { kind: "settle", linkId: LINK });
    assert.deepEqual(decide({}, { discountCodeId: "code_1" }), { kind: "settle", linkId: LINK });
    assert.deepEqual(decide({ amount: "49.01" }), { kind: "settle", linkId: LINK });
  });

  test("a closed attempt that still has a link is settled, since the link may have been paid", () => {
    for (const status of ["FAILED", "CANCELLED", "EXPIRED"]) {
      assert.deepEqual(decide({ status }), { kind: "settle", linkId: LINK }, status);
    }
  });

  test("an attempt with no link: pending while fresh, then unstarted", () => {
    assert.deepEqual(decide({ providerSessionId: null, status: "CREATED", createdAt: new Date(now.getTime() - 1000) }), { kind: "pending" });
    assert.deepEqual(decide({ providerSessionId: null, status: "CREATED", createdAt: new Date(now.getTime() - 60 * 60 * 1000) }), { kind: "unstarted" });
    assert.deepEqual(decide({ providerSessionId: null, status: "FAILED" }), { kind: "unstarted" });
  });

  test("anything that is not this browser's Stream attempt is only shown", () => {
    assert.deepEqual(decide({ provider: "GEIDEA" }), { kind: "open" });
    assert.deepEqual(decide({ clientTokenHash: "b".repeat(64) }), { kind: "open" });
    assert.deepEqual(decide({ clientTokenHash: null }), { kind: "open" });
    assert.deepEqual(decide({ productId: "prod_2" }), { kind: "open" });
    assert.deepEqual(decide({ environment: "PRODUCTION" }), { kind: "open" });
    assert.deepEqual(decide({ status: "SOMETHING_NEW" }), { kind: "open" });
    assert.deepEqual(decide({ providerSessionId: null, status: "SESSION_CREATED" }), { kind: "open" });
  });

  test("Stream and Geidea attempts never share a key", () => {
    assert.equal(attempt.streamAttemptKey(HASH, "prod_1"), `stream:${HASH}:prod_1`);
  });
});

describe("the pay button", () => {
  const input = { productId: "prod_1", buyerEmail: "b@example.com", buyerName: "B", discountCode: null };
  type Reply = { ok: boolean; status: number; body: unknown };

  function host(replies: Reply[], lock: "held" | "busy" | "throws" = "held") {
    const sent: { url: string; body: unknown }[] = [];
    return {
      sent,
      post: async (url: string, body: unknown) => {
        sent.push({ url, body });
        const reply = replies.shift();
        if (!reply) throw new Error("no reply left");
        return reply;
      },
      withLock: async <T>(_name: string, task: () => Promise<T>) => {
        if (lock === "throws") throw new Error("no locks");
        if (lock === "busy") return { held: false as const };
        return { held: true as const, value: await task() };
      },
    };
  }

  test("a link is followed only when it is https", async () => {
    const h = host([{ ok: true, status: 200, body: { url: "https://pay.example/s/1" } }]);
    assert.deepEqual(await start.startStreamCheckout(h as never, input), { kind: "pay", url: "https://pay.example/s/1" });
    assert.deepEqual(h.sent, [{ url: "/api/checkout/stream", body: { productId: "prod_1", buyerEmail: "b@example.com", buyerName: "B" } }]);

    for (const url of ["http://pay.example/s/1", "javascript:alert(1)", "/relative", "", 5, undefined]) {
      const bad = await start.startStreamCheckout(host([{ ok: true, status: 200, body: { url } }]) as never, input);
      assert.equal(bad.kind, "problem", String(url));
    }
  });

  test("the identity answer is followed by exactly one more request", async () => {
    const h = host([
      { ok: false, status: 428, body: { error: "identity_required" } },
      { ok: true, status: 200, body: { url: "https://pay.example/s/1" } },
    ]);
    assert.equal((await start.startStreamCheckout(h as never, input)).kind, "pay");
    assert.equal(h.sent.length, 2);

    const twice = host([
      { ok: false, status: 428, body: { error: "identity_required" } },
      { ok: false, status: 428, body: { error: "identity_required" } },
      { ok: true, status: 200, body: { url: "https://pay.example/s/1" } },
    ]);
    assert.equal((await start.startStreamCheckout(twice as never, input)).kind, "problem");
    assert.equal(twice.sent.length, 2);
  });

  test("an attempt that may be paid sends the buyer to SaiFlow's own status page only", async () => {
    const path = `/success?ref=${REF}`;
    const ok = await start.startStreamCheckout(host([{ ok: false, status: 409, body: { error: "already_paid", statusPath: path } }]) as never, input);
    assert.deepEqual(ok, { kind: "status", path });
    for (const statusPath of ["https://evil.example/success?ref=" + REF, "/success?ref=abc", "//evil.example", undefined]) {
      const bad = await start.startStreamCheckout(host([{ ok: false, status: 409, body: { statusPath } }]) as never, input);
      assert.equal(bad.kind, "problem", String(statusPath));
    }
  });

  test("a refused code is reported as such, and the code is only sent when there is one", async () => {
    const h = host([{ ok: false, status: 400, body: { error: "invalid_discount" } }]);
    assert.deepEqual(await start.startStreamCheckout(h as never, { ...input, discountCode: "SAVE20" }), { kind: "invalid_discount" });
    assert.deepEqual((h.sent[0].body as Record<string, unknown>).discountCode, "SAVE20");
  });

  test("without the lock nothing is sent", async () => {
    const busy = host([], "busy");
    assert.deepEqual(await start.startStreamCheckout(busy as never, input), { kind: "problem", problem: "lock_unavailable" });
    assert.equal(busy.sent.length, 0);
    const broken = host([], "throws");
    assert.equal((await start.startStreamCheckout(broken as never, input)).kind, "problem");
    assert.equal(broken.sent.length, 0);
  });

  test("a server error is a problem, never a payment page", async () => {
    for (const status of [500, 502, 503, 429, 400]) {
      const out = await start.startStreamCheckout(host([{ ok: false, status, body: { error: "x", url: "https://pay.example" } }]) as never, input);
      assert.equal(out.kind, "problem", String(status));
    }
  });
});

describe("what ships with the change", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

  test("the migration only adds one enum value", () => {
    const sql = read("prisma/migrations/20270101120000_stream_provider/migration.sql")
      .split("\n")
      .filter((line) => line.trim().length > 0 && !line.trim().startsWith("--"));
    assert.deepEqual(sql, [`ALTER TYPE "PaymentProvider" ADD VALUE 'STREAM';`]);
  });

  test("the schema's provider enum keeps every old provider", () => {
    const schema = read("prisma/schema.prisma");
    const block = /enum PaymentProvider \{([\s\S]*?)\}/.exec(schema);
    assert.ok(block);
    for (const name of ["GEIDEA", "PAYPAL", "STREAM"]) assert.match(block[1], new RegExp(`\\b${name}\\b`));
  });

  test("the old providers' code is still there", () => {
    for (const path of [
      "app/api/checkout/route.ts",
      "app/api/webhooks/geidea/route.ts",
      "lib/payments/geidea/callback.ts",
      "app/api/paypal/create-order/route.ts",
      "lib/payments/paypal/fulfil.ts",
    ]) {
      assert.ok(read(path).length > 200, path);
    }
  });

  test("both languages carry the same Stream texts", () => {
    const en = JSON.parse(read("messages/en.json")).checkout as Record<string, string>;
    const ar = JSON.parse(read("messages/ar.json")).checkout as Record<string, string>;
    for (const key of ["testModeBodyStream", "founderTestBodyLiveStream", "founderTestBodyTestStream", "streamNote"]) {
      assert.ok(typeof en[key] === "string" && en[key].length > 0, `en ${key}`);
      assert.ok(typeof ar[key] === "string" && ar[key].length > 0, `ar ${key}`);
      assert.match(ar[key], /[\u0600-\u06FF]/, `ar ${key} is Arabic`);
    }
  });

  test("PayPal stays the second option, labelled for buyers abroad only when Stream is the card option", () => {
    const payment = read("components/checkout/CheckoutPayment.tsx");
    assert.ok(payment.indexOf("<StreamCheckout") < payment.indexOf("<PayPalCheckout"), "Stream first, PayPal below");
    assert.match(payment, /<PayPalCheckout[\s\S]*?international=\{streamCheckout\}[\s\S]*?\/>/);
    const paypal = read("components/checkout/PayPalCheckout.tsx");
    assert.match(paypal, /international = false,/);
    assert.match(paypal, /\{international && <p [^>]*>\{t\("payPalInternational"\)\}<\/p>\}/);
    const en = JSON.parse(read("messages/en.json")).checkout as Record<string, string>;
    const ar = JSON.parse(read("messages/ar.json")).checkout as Record<string, string>;
    assert.equal(en.payPalInternational, "For buyers outside Saudi Arabia.");
    assert.equal(ar.payPalInternational, "للمشترين من خارج السعودية.");
  });

  test("the privacy policy names Stream by the name on its own site", () => {
    const policy = read("app/privacy/page.tsx");
    assert.ok(policy.includes("<strong>Card payments (Stream):</strong>"));
    assert.ok(policy.includes("Stream Company for Payments, Riyadh, Saudi Arabia, streampay.sa"));
    assert.ok(policy.includes("<strong>Card payments (Geidea):</strong>"), "Geidea is still named");
  });

  test("no Stream key name is exposed to the browser", () => {
    const envSource = read("lib/env.ts");
    assert.ok(!/NEXT_PUBLIC_STREAM/.test(envSource));
    for (const path of ["components/checkout/StreamCheckout.tsx", "lib/checkout/stream-start.ts"]) {
      assert.ok(!/STREAM_API|STREAM_WEBHOOK|x-api-key/i.test(read(path)), path);
    }
  });
});
