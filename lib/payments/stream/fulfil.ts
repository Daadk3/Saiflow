/**
 * The one place a Stream payment becomes an Order.
 *
 * Three callers end here: the webhook (Stream telling SaiFlow something
 * happened), the buyer's return (app/api/stream/return), and the checkout
 * route when it finds an older attempt of the same browser. None of them
 * brings proof. Each only says which attempt to look at, and this module
 * then asks Stream itself, with SaiFlow's own key, for the invoice that
 * pays that attempt's own payment link (lib/payments/stream/client,
 * findPaidStreamInvoice, and lib/payments/stream/verify, paidVerdict):
 * completed, in SAR, for exactly the attempt's amount, fully paid, not
 * refunded, and on that link. Only then is an Order written.
 *
 * Whichever caller gets there first fulfils; the others find the attempt
 * already PAID and answer "already_fulfilled". Two arriving at the same
 * moment are settled by the database, exactly as for Geidea and PayPal:
 *
 *   1. a conditional update claims the attempt (status not PAID, and still
 *      this link), so only one caller sees count 1;
 *   2. the Order's unique merchant reference and unique
 *      (paymentProvider, providerOrderId) refuse a second insert.
 *
 * The Order is built from the attempt, never from Stream: the SAR price,
 * the stored product, the stored buyer. Stream contributes only its invoice
 * id. The receipt and the seller/founder notice go out once, only from the
 * caller that created the Order.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { sendPurchaseEmail } from "@/lib/email";
import { runAfterResponse } from "@/lib/after-response";
import { notifySaleFulfilled } from "@/lib/notify";
import { fromHalalas, saleBreakdown } from "@/lib/pricing";
import { redactId } from "@/lib/redact-id";
import { receiptAccessUrl, receiptDownloadUrl } from "@/lib/download-links";
import { reviewPageUrl } from "@/lib/review-links";
import { canonicalAmount } from "@/lib/payments/geidea/callback";
import { DISCOUNT_SESSION_SELECT, countDiscountUse, orderDiscountFields } from "@/lib/discounts/fulfil";
import { grantHostedAgentForOrder } from "@/lib/hosted-agents/grant";
import { streamConfig, streamEnvironment } from "@/lib/payments/stream/config";
import { findPaidStreamInvoice, verifyStreamMode } from "@/lib/payments/stream/client";

export const STREAM_SESSION_SELECT = {
  id: true,
  merchantReferenceId: true,
  provider: true,
  environment: true,
  amount: true,
  currency: true,
  status: true,
  productId: true,
  providerSessionId: true,
  buyerEmail: true,
  buyerName: true,
  founderTest: true,
  order: { select: { id: true } },
  ...DISCOUNT_SESSION_SELECT,
} as const;

export interface StreamSession {
  id: string;
  merchantReferenceId: string;
  provider: string;
  environment: "TEST" | "PRODUCTION";
  amount: Prisma.Decimal;
  currency: string;
  status: string;
  productId: string;
  /** Stream's payment link id. */
  providerSessionId: string | null;
  buyerEmail: string | null;
  buyerName: string | null;
  founderTest: boolean;
  order: { id: string } | null;
  /** Absent or null at full price (lib/discounts/fulfil). */
  discountCodeId?: string | null;
  originalAmount?: Prisma.Decimal | null;
  discountAmount?: Prisma.Decimal | null;
}

export type StreamSettleResult =
  | { kind: "fulfilled"; orderId: string }
  | { kind: "already_fulfilled" }
  /** Stream has no invoice that pays this attempt. Nothing was written. */
  | { kind: "unpaid" }
  /** This attempt cannot be checked or fulfilled from here. Nothing was written. */
  | { kind: "blocked"; reason: string };

type LogFields = Record<string, string | number | null | undefined>;

/** Identifiers, reasons and short codes only. Never a key, a body or a URL. */
export function streamLog(scope: string, level: "log" | "warn" | "error", event: string, fields: LogFields = {}): void {
  const text = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  console[level](`[Stream ${scope}] ${event}${text.length > 0 ? ` ${text}` : ""}`);
}

class FulfilmentBlocked extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`fulfilment blocked: ${reason}`);
    this.name = "FulfilmentBlocked";
    this.reason = reason;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/**
 * Ask Stream whether this attempt was paid and, if it was, make its Order.
 *
 * `hintInvoiceId` is what a return address or a webhook named; it is only a
 * place to look first. A failed call to Stream is thrown (StreamError), so
 * the caller can answer "try again" instead of "unpaid".
 */
export async function settleStreamAttempt(
  session: StreamSession,
  hintInvoiceId: string | null,
  scope: "webhook" | "return" | "checkout"
): Promise<StreamSettleResult> {
  const ids = { session: session.id, ref: redactId(session.merchantReferenceId) };
  if (session.order !== null) return { kind: "already_fulfilled" };

  const blocked = (reason: string): StreamSettleResult => {
    streamLog(scope, "error", "blocked", { reason, ...ids });
    return { kind: "blocked", reason };
  };
  const config = streamConfig();
  if (config === null) return blocked("not_configured");
  if (session.provider !== "STREAM") return blocked("provider");
  const linkId = session.providerSessionId;
  if (linkId === null || linkId.length === 0) return blocked("no_link");
  // An attempt made against the other Stream account cannot be answered for
  // by this deployment's key: asked about a link it never saw, it would say
  // "no invoices" however that link was paid.
  if (session.environment !== streamEnvironment(config.env)) return blocked("environment");
  if (session.currency !== "SAR") return blocked("currency");
  const amountSar = canonicalAmount(session.amount);
  if (amountSar === null) return blocked("amount");
  // The key must be the kind STREAM_ENV says, by Stream's own answer.
  if (!(await verifyStreamMode(config))) return blocked("mode_mismatch");

  const invoice = await findPaidStreamInvoice(config, { linkId, amountSar }, hintInvoiceId);
  if (invoice === null) {
    streamLog(scope, "log", "unpaid", ids);
    return { kind: "unpaid" };
  }

  const result = await fulfil(session, linkId, invoice.id, new Date());
  if (result.kind === "blocked") return blocked(result.reason);
  if (result.kind === "already_fulfilled") {
    streamLog(scope, "log", "duplicate", ids);
    return result;
  }
  streamLog(scope, "log", "fulfilled", { order: redactId(result.orderId), invoice: invoice.id, ...ids });
  await sendReceipt(session, result.orderId, result.productName, result.hosted);
  await runAfterResponse(() =>
    notifySaleFulfilled({
      orderId: result.orderId,
      productId: session.productId,
      productName: result.productName,
      amount: session.amount,
      currency: session.currency,
      environment: session.environment,
      founderTest: session.founderTest,
      buyerName: session.buyerName,
      buyerEmail: session.buyerEmail,
    })
  );
  return { kind: "fulfilled", orderId: result.orderId };
}

type FulfilResult =
  | { kind: "fulfilled"; orderId: string; productName: string; hosted: boolean }
  | { kind: "already_fulfilled" }
  | { kind: "blocked"; reason: string };

async function fulfil(session: StreamSession, linkId: string, invoiceId: string, receivedAt: Date): Promise<FulfilResult> {
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // A paid attempt is honoured whatever it was marked since (failed,
      // cancelled, replaced): only PAID stops a claim.
      const claimed = await tx.paymentSession.updateMany({
        where: { id: session.id, provider: "STREAM", status: { not: "PAID" }, providerSessionId: linkId },
        data: {
          status: "PAID",
          providerOrderId: invoiceId,
          providerStatus: "COMPLETED",
          failureReason: null,
          callbackReceivedAt: receivedAt,
        },
      });
      if (claimed.count !== 1) {
        const existing = await tx.order.findFirst({
          where: {
            OR: [
              { merchantReferenceId: session.merchantReferenceId },
              { paymentProvider: "STREAM", providerOrderId: invoiceId },
            ],
          },
          select: { id: true },
        });
        return existing
          ? ({ kind: "already_fulfilled" } as const)
          : ({ kind: "blocked", reason: "not_claimable" } as const);
      }

      const product = await tx.product.findUnique({
        where: { id: session.productId },
        select: { name: true, deliveryType: true },
      });
      if (!product) throw new FulfilmentBlocked("product_missing");

      // The SAR split, from the SAR amount the attempt recorded.
      const split = saleBreakdown(session.amount);
      if (!split) throw new FulfilmentBlocked("amount_unparseable");

      const created = await tx.order.create({
        data: {
          productId: session.productId,
          productName: product.name,
          price: session.amount,
          customerEmail: session.buyerEmail ?? "",
          customerName: session.buyerName ?? null,
          stripeSessionId: null,
          paymentProvider: "STREAM",
          providerOrderId: invoiceId,
          merchantReferenceId: session.merchantReferenceId,
          paymentEnvironment: session.environment,
          currency: session.currency,
          grossAmount: fromHalalas(split.grossHalalas),
          platformFeeAmount: fromHalalas(split.commissionHalalas),
          sellerNetAmount: fromHalalas(split.sellerNetHalalas),
          commissionRateBps: split.rateBps,
          commissionVersion: split.version,
          founderTest: session.founderTest,
          ...orderDiscountFields(session),
        },
        select: { id: true },
      });
      // The payment is confirmed and this caller claimed the attempt: the
      // code's one use is counted here, in the same transaction.
      await countDiscountUse(tx, session);
      // Hosted مجيب pass: adds its messages to the buyer's agent, once per
      // Order (unique orderId). Does nothing for any other product.
      await grantHostedAgentForOrder(tx, {
        id: created.id,
        productId: session.productId,
        customerEmail: session.buyerEmail,
      });
      return {
        kind: "fulfilled",
        orderId: created.id,
        productName: product.name,
        hosted: product.deliveryType === "HOSTED_ACCESS",
      } as const;
    });
  } catch (error) {
    if (error instanceof FulfilmentBlocked) return { kind: "blocked", reason: error.reason };
    if (isUniqueViolation(error)) return { kind: "already_fulfilled" };
    throw error;
  }
}

/** Same receipt as a Geidea or PayPal purchase: signed, dated link, only when the buyer's email is known. */
async function sendReceipt(session: StreamSession, orderId: string, productName: string, hosted: boolean): Promise<void> {
  if (!session.buyerEmail) return;
  const base = env.NEXTAUTH_URL;
  if (!base) return;
  try {
    let reviewUrl: string | undefined;
    try {
      reviewUrl = reviewPageUrl(
        base,
        { orderId, productId: session.productId, customerEmail: session.buyerEmail },
        env.NEXTAUTH_SECRET
      );
    } catch {
      reviewUrl = undefined;
    }
    const amountPaid = { amount: session.amount, currency: session.currency };
    if (hosted) {
      await sendPurchaseEmail({
        customerEmail: session.buyerEmail,
        productName,
        downloadUrl: receiptAccessUrl(base, { orderId, productId: session.productId }, env.NEXTAUTH_SECRET),
        amountPaid,
        deliveryType: "HOSTED_ACCESS",
        reviewUrl,
      });
      return;
    }
    await sendPurchaseEmail({
      customerEmail: session.buyerEmail,
      productName,
      downloadUrl: receiptDownloadUrl(base, { orderId, productId: session.productId }, env.NEXTAUTH_SECRET),
      amountPaid,
      reviewUrl,
    });
  } catch (error) {
    streamLog("fulfil", "warn", "receipt_failed", { error: error instanceof Error ? error.name : "Error", order: redactId(orderId) });
  }
}
