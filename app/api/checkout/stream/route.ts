/**
 * Stream checkout: start (or resume) one payment for one product.
 *
 * Called by SaiFlow's checkout page when Stream is the card provider
 * (lib/payments/provider). The answer is `{ url }`: Stream's own hosted
 * payment page, where the buyer types the card. Card data never touches
 * SaiFlow.
 *
 * THE SAME CONTRACT AS THE GEIDEA ROUTE, which is not used while Stream is
 * active and is not changed:
 *
 *   - every checkout gate runs first (lib/payments/stream/gate), including
 *     PRE_LAUNCH_MODE, LIVE_PAYMENTS_MODE and the founder-test cap;
 *   - the body contributes only productId, buyerEmail, buyerName and an
 *     optional discountCode, which is only the code's text. No amount is
 *     ever read from the request: it is the product row's price, less a
 *     valid code, computed here;
 *   - a PaymentSession is written BEFORE Stream is asked for anything. It is
 *     an attempt, never a purchase. Only lib/payments/stream/fulfil, after
 *     it has fetched a matching paid invoice from Stream itself, creates an
 *     Order;
 *   - one current attempt per browser and product
 *     (lib/payments/stream/attempt): a reload or a second tab gets the same
 *     link again, never a second payable one.
 *
 * STREAM CALLS, AND WHAT A FAILURE DOES. A link sells a product, so each new
 * attempt makes a one-off Stream product at the attempt's amount and then a
 * link that can be paid once. Neither call is ever repeated automatically
 * (Stream has no idempotency key). If either fails the attempt closes as
 * failed, no link reached the browser, and the buyer's next try starts
 * clean. The link Stream returns must state SAR and exactly the attempt's
 * amount; one that does not is switched off and never handed out.
 */

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { redactId } from "@/lib/redact-id";
import { normalizeBuyerEmail } from "@/lib/checkout/buyer-email";
import { normalizeBuyerName } from "@/lib/checkout/buyer-name";
import { SESSION_CREATE_FAILED, bearerCookie, bearerHash, newBearer, readBearer } from "@/lib/checkout/attempt";
import { withinFounderCap } from "@/lib/payments/live-mode";
import { hasCode } from "@/lib/discounts/code";
import { INVALID_DISCOUNT, attemptDiscountFields, resolveDiscount, type AppliedDiscount } from "@/lib/discounts/resolve";
import type { StreamConfig } from "@/lib/payments/stream/config";
import {
  StreamError,
  createStreamLink,
  createStreamProduct,
  deactivateStreamLink,
  getStreamLink,
  verifyStreamMode,
} from "@/lib/payments/stream/client";
import { halalas } from "@/lib/payments/stream/verify";
import { streamAccessGate, streamSellable } from "@/lib/payments/stream/gate";
import {
  LINK_LIFETIME_MS,
  SUPERSEDED_LINK,
  decideStream,
  streamAttemptKey,
  type StreamExpected,
} from "@/lib/payments/stream/attempt";
import { STREAM_SESSION_SELECT, settleStreamAttempt, streamLog, type StreamSession } from "@/lib/payments/stream/fulfil";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CURRENCY = "SAR";

type Held = StreamSession & { clientTokenHash: string | null; expiresAt: Date | null; createdAt: Date };

const HELD_SELECT = { ...STREAM_SESSION_SELECT, clientTokenHash: true, expiresAt: true, createdAt: true } as const;

/**
 * The origin Stream sends the buyer back to. Never taken from the request.
 *
 * NEXTAUTH_URL when this deployment has one (the production domain,
 * localhost), exactly as the Geidea route does. A Vercel Preview usually has
 * none, so there it is Vercel's own address for this branch or deployment
 * (VERCEL_BRANCH_URL / VERCEL_URL, set by the platform): the return must
 * reach THIS deployment and its database, and on a Preview the return is
 * what confirms the payment, because Stream's webhook cannot get past
 * Vercel's sign-in. https is required except on localhost.
 */
const VERCEL_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/;

function trustedOrigin(): URL | null {
  const raw = env.NEXTAUTH_URL;
  if (!raw) {
    if (process.env.VERCEL_ENV !== "preview") return null;
    for (const host of [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]) {
      if (typeof host === "string" && host.length <= 253 && VERCEL_HOST.test(host)) return new URL(`https://${host}`);
    }
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
  return url;
}

function statusPathFor(merchantReferenceId: string): string {
  return `/success?ref=${encodeURIComponent(merchantReferenceId)}`;
}

function errorFields(error: unknown) {
  if (error instanceof StreamError) return { error: error.name, status: error.status ?? undefined, code: error.code ?? undefined };
  return { error: error instanceof Error ? error.name : "Error" };
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
}

function conflict(error: "already_paid" | "attempt_open" | "attempt_pending", statusPath?: string): NextResponse {
  return NextResponse.json(statusPath ? { error, statusPath } : { error }, { status: 409 });
}

/**
 * What to do about this browser's existing attempt for this product.
 * Returns a response to send, or null once the attempt was released and a
 * new one may start. Nothing new is ever started on a release that did not
 * happen.
 */
async function answerHeld(
  held: Held,
  key: string,
  expected: StreamExpected,
  config: StreamConfig,
  buyer: { email: string; name: string },
  cookie: string
): Promise<NextResponse | null> {
  const statusPath = statusPathFor(held.merchantReferenceId);
  const ids = { attempt: held.id, ref: redactId(held.merchantReferenceId) };
  const decision = decideStream(held, expected, new Date());

  if (decision.kind === "paid") return conflict("already_paid", statusPath);
  if (decision.kind === "confirming") return conflict("attempt_open", statusPath);
  if (decision.kind === "pending") return conflict("attempt_pending");
  if (decision.kind === "open") {
    streamLog("checkout", "log", "attempt_open", ids);
    return conflict("attempt_open", held.provider === "STREAM" ? statusPath : undefined);
  }

  if (decision.kind === "unstarted") {
    // No link was ever stored, so no browser can pay it. Released in one
    // conditional statement; a CREATED one is closed in the same statement,
    // so a request still creating it finds its own store refused.
    const released = await prisma.paymentSession.updateMany({
      where: { id: held.id, currentAttemptKey: key, status: held.status as "CREATED" | "FAILED", providerSessionId: null },
      data:
        held.status === "CREATED"
          ? { currentAttemptKey: null, status: "FAILED", failureReason: "superseded_before_session" }
          : { currentAttemptKey: null },
    });
    if (released.count !== 1) return conflict("attempt_pending");
    streamLog("checkout", "log", "attempt_superseded", ids);
    return null;
  }

  // From here a link may have reached a browser. Stream is asked.
  const linkId = decision.linkId;
  let link;
  try {
    link = await getStreamLink(config, linkId);
  } catch (error) {
    streamLog("checkout", "warn", "link_read_failed", { ...ids, ...errorFields(error) });
    return conflict("attempt_open", statusPath);
  }

  if (decision.kind === "resume" && link.status === "ACTIVE") {
    if (held.buyerEmail !== buyer.email || held.buyerName !== buyer.name) {
      // The buyer corrected the receipt address or name before paying.
      await prisma.paymentSession.updateMany({
        where: { id: held.id, currentAttemptKey: key, status: { not: "PAID" } },
        data: { buyerEmail: buyer.email, buyerName: buyer.name },
      });
    }
    streamLog("checkout", "log", "attempt_resumed", ids);
    return NextResponse.json({ url: link.url, statusPath }, { headers: { "Set-Cookie": cookie } });
  }

  // The link ran out, the terms changed, or Stream no longer lists it as
  // active. First the door is closed, then Stream is asked what came in.
  try {
    if (link.status === "ACTIVE") await deactivateStreamLink(config, linkId);
    const settled = await settleStreamAttempt(held, null, "checkout");
    if (settled.kind === "fulfilled" || settled.kind === "already_fulfilled") return conflict("already_paid", statusPath);
    if (settled.kind !== "unpaid") return conflict("attempt_open", statusPath);
  } catch (error) {
    streamLog("checkout", "warn", "settle_failed", { ...ids, ...errorFields(error) });
    return conflict("attempt_open", statusPath);
  }

  // Unpaid, and its link takes no new payment. It stops being current. A
  // payment that was already in flight is still honoured on this attempt by
  // the webhook: only PAID stops a claim.
  const released = await prisma.paymentSession.updateMany({
    where: { id: held.id, currentAttemptKey: key, status: { not: "PAID" }, providerSessionId: linkId },
    data: { currentAttemptKey: null, status: "CANCELLED", failureReason: SUPERSEDED_LINK },
  });
  if (released.count !== 1) return conflict("attempt_pending");
  streamLog("checkout", "log", "attempt_released_unpaid", ids);
  return null;
}

export async function POST(req: Request) {
  const gate = await streamAccessGate();
  if (!gate.ok) {
    if (gate.refusal.reason !== "pre_launch") streamLog("checkout", "warn", "refused", { reason: gate.refusal.reason });
    return NextResponse.json(gate.refusal.body, { status: gate.refusal.status });
  }
  const { config } = gate;

  if (!rateLimiters.checkout(getClientIp(req)).success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return NextResponse.json({ error: "malformed" }, { status: 400 });
    }
    const productId = typeof body.productId === "string" ? body.productId : "";
    if (!productId) return NextResponse.json({ error: "Product ID is required" }, { status: 400 });
    const buyerEmail = normalizeBuyerEmail(body.buyerEmail);
    if (buyerEmail === null) return NextResponse.json({ error: "invalid_email" }, { status: 400 });
    const buyerName = normalizeBuyerName(body.buyerName);
    if (buyerName === null) return NextResponse.json({ error: "invalid_name" }, { status: 400 });

    const sellable = await streamSellable(productId);
    if (!sellable.ok) {
      streamLog("checkout", "warn", "refused", { reason: sellable.refusal.reason, product: productId.slice(0, 40) });
      return NextResponse.json(sellable.refusal.body, { status: sellable.refusal.status });
    }
    const { product } = sellable;

    // DISCOUNT CODE, exactly as in the other checkout routes: the same
    // lookup, the same rules, one generic refusal. A code never counts as
    // used here; that happens only when the payment is confirmed.
    let amount = product.amountSar;
    let discount: AppliedDiscount | null = null;
    if (hasCode(body.discountCode)) {
      if (
        !rateLimiters.discountCheck(getClientIp(req)).success ||
        !rateLimiters.discountCheckShop(product.shopId).success
      ) {
        return NextResponse.json({ error: "Too many requests" }, { status: 429 });
      }
      const resolved = await resolveDiscount({
        shopId: product.shopId,
        productId: product.id,
        price: product.price,
        rawCode: body.discountCode,
      });
      if (resolved.kind === "invalid") {
        streamLog("checkout", "log", "refused", { reason: "discount", detail: resolved.reason, product: product.id });
        return NextResponse.json({ error: INVALID_DISCOUNT, message: "This code isn't valid." }, { status: 400 });
      }
      discount = resolved.discount;
      amount = discount.finalAmount;
    }
    // A founder test charges a real card: small amounts only.
    if (gate.founderTest && !withinFounderCap(amount)) {
      streamLog("checkout", "warn", "refused", { reason: "founder_test_amount", product: product.id });
      return NextResponse.json({ error: "founder_test_amount" }, { status: 400 });
    }

    // Both return addresses come from the deployment's own origin.
    const origin = trustedOrigin();
    if (origin === null) {
      streamLog("checkout", "error", "refused", { reason: "site_url", product: product.id });
      return NextResponse.json({ error: "payment_unavailable", message: "Payments are not yet available." }, { status: 503 });
    }

    // THE BROWSER'S CHECKOUT IDENTITY COMES FIRST (lib/checkout/attempt). A
    // request without the bearer is given one and nothing else: no attempt,
    // nothing asked of Stream.
    const heldBearer = readBearer(req.headers.get("cookie"));
    const secureCookie = origin.protocol === "https:";
    if (heldBearer === null) {
      return NextResponse.json(
        { error: "identity_required" },
        { status: 428, headers: { "Set-Cookie": bearerCookie(newBearer(), secureCookie) } }
      );
    }
    const tokenHash = bearerHash(heldBearer);
    const key = streamAttemptKey(tokenHash, product.id);
    const cookie = bearerCookie(heldBearer, secureCookie);
    const expected: StreamExpected = {
      tokenHash,
      productId: product.id,
      environment: gate.environment,
      amount,
      currency: CURRENCY,
      discountCodeId: discount?.codeId ?? null,
    };

    // The key must be the kind STREAM_ENV says it is, by Stream's own
    // answer, before anything is read from or created at Stream.
    let modeOk = false;
    try {
      modeOk = await verifyStreamMode(config);
    } catch (error) {
      streamLog("checkout", "warn", "mode_check_failed", errorFields(error));
      return NextResponse.json(
        { error: "payment_unavailable", message: "The payment service could not start a checkout. Please try again." },
        { status: 502 }
      );
    }
    if (!modeOk) {
      streamLog("checkout", "error", "refused", { reason: "stream_mode_mismatch" });
      return NextResponse.json({ error: "payment_unavailable", message: "Payments are not yet available." }, { status: 503 });
    }

    const held = (await prisma.paymentSession.findUnique({
      where: { currentAttemptKey: key },
      select: HELD_SELECT,
    })) as Held | null;
    if (held !== null) {
      const answer = await answerHeld(held, key, expected, config, { email: buyerEmail, name: buyerName }, cookie);
      if (answer !== null) return answer;
    }

    const merchantReferenceId = randomUUID();
    const expiresAt = new Date(Date.now() + LINK_LIFETIME_MS);
    let attempt: { id: string };
    try {
      attempt = await prisma.paymentSession.create({
        data: {
          merchantReferenceId,
          provider: "STREAM",
          productId: product.id,
          // What will be charged: the row's price, or that price less the
          // code. The paid invoice is checked against this, and the Order,
          // the commission and the seller's share are computed from it.
          amount,
          ...attemptDiscountFields(discount),
          currency: CURRENCY,
          environment: gate.environment,
          status: "CREATED",
          buyerEmail,
          buyerName,
          expiresAt,
          clientTokenHash: tokenHash,
          currentAttemptKey: key,
          presentation: "REDIRECT",
          founderTest: gate.founderTest,
        },
        select: { id: true },
      });
    } catch (error) {
      // Another request from this browser made the current attempt first.
      if (errorCode(error) === "P2002") return conflict("attempt_pending");
      if (errorCode(error) === "P2003") return NextResponse.json({ error: "Product not found" }, { status: 404 });
      throw error;
    }
    const ids = { attempt: attempt.id, ref: redactId(merchantReferenceId), product: product.id };

    // The buyer comes back to SaiFlow's own return route, which asks Stream
    // before saying anything. The reference is in the path, so nothing
    // depends on how Stream adds its own query to the address. A failed
    // payment returns to the checkout page, where the same link is offered
    // again.
    const successUrl = new URL(`/api/stream/return/${merchantReferenceId}`, origin).toString();
    const failureUrl = new URL(
      `/checkout/${encodeURIComponent(product.shopSlug)}/${encodeURIComponent(product.slug)}`,
      origin
    ).toString();

    const closeFailed = () =>
      prisma.paymentSession.updateMany({
        where: { id: attempt.id, status: "CREATED" },
        data: { status: "FAILED", failureReason: SESSION_CREATE_FAILED, currentAttemptKey: null },
      });
    const unavailable = () =>
      NextResponse.json(
        { error: "payment_unavailable", message: "The payment service could not start a checkout. Please try again." },
        { status: 502 }
      );

    let link;
    try {
      const streamProductId = await createStreamProduct(config, { name: product.name, amountSar: amount });
      link = await createStreamLink(config, {
        name: product.name,
        productId: streamProductId,
        merchantReferenceId,
        successUrl,
        failureUrl,
        validUntil: expiresAt,
      });
    } catch (error) {
      // No link reached the browser, so nothing can pay this attempt.
      await closeFailed();
      streamLog("checkout", "warn", "link_create_failed", { ...ids, ...errorFields(error) });
      return unavailable();
    }

    // Stream's own statement of what the link charges must be the attempt's
    // amount in SAR. Anything else (tax added on top, a wrong currency) is
    // switched off and never shown to a buyer.
    if (link.status !== "ACTIVE" || link.currency !== CURRENCY || halalas(link.amount) !== halalas(amount)) {
      await closeFailed();
      streamLog("checkout", "error", "link_terms_mismatch", { ...ids, linkStatus: link.status, linkCurrency: link.currency ?? undefined });
      try {
        await deactivateStreamLink(config, link.id);
      } catch (error) {
        streamLog("checkout", "error", "link_deactivate_failed", { ...ids, ...errorFields(error) });
      }
      return unavailable();
    }

    // Stored before any reply carries the link, and only while the attempt
    // is still CREATED. If it is not, it was replaced meanwhile: this link
    // goes to no browser and is switched off.
    const stored = await prisma.paymentSession.updateMany({
      where: { id: attempt.id, status: "CREATED" },
      data: { providerSessionId: link.id, status: "SESSION_CREATED" },
    });
    if (stored.count !== 1) {
      streamLog("checkout", "warn", "link_withheld", ids);
      try {
        await deactivateStreamLink(config, link.id);
      } catch (error) {
        streamLog("checkout", "error", "link_deactivate_failed", { ...ids, ...errorFields(error) });
      }
      return conflict("attempt_pending");
    }
    streamLog("checkout", "log", "link_created", {
      ...ids,
      environment: gate.environment,
      founderTest: gate.founderTest ? "yes" : undefined,
    });

    return NextResponse.json(
      { url: link.url, statusPath: statusPathFor(merchantReferenceId) },
      { headers: { "Set-Cookie": cookie } }
    );
  } catch (error) {
    streamLog("checkout", "error", "unhandled", { error: error instanceof Error ? error.name : "Error" });
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
