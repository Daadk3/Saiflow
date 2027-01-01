/**
 * The gates a Stream checkout passes before any money is involved.
 *
 * The same gates, in the same order, as the Geidea checkout route
 * (app/api/checkout/route.ts) and the PayPal gate (lib/payments/paypal/gate):
 * pre-launch and founder access, a real product, moderation and shop
 * visibility, hosted-access readiness or the two file-safety gates, the SAR
 * price and currency, and which provider account this deployment may use
 * (lib/payments/live-mode). Then the Stream-specific parts: Stream is the
 * active card provider (lib/payments/provider) and is configured.
 *
 * Nothing the browser sends decides anything here except which product.
 */

import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { isDeliverableSafe } from "@/lib/file-safety";
import { extrasAreSafe } from "@/lib/product-deliverables";
import { hostedAccessReady } from "@/lib/hosted-access/validate";
import { unsellableReason } from "@/lib/sellable";
import { canonicalAmount } from "@/lib/payments/geidea/callback";
import { accountAllowed, productionAccountHere } from "@/lib/payments/live-mode";
import { currentCheckoutAccess } from "@/lib/payments/request-access";
import { cardProvider } from "@/lib/payments/provider";
import { streamAccount, streamConfig, streamEnvironment, type StreamConfig } from "@/lib/payments/stream/config";

export type Refusal = { status: number; body: Record<string, unknown>; reason: string };

const UNAVAILABLE = { error: "payment_unavailable", message: "Payments are not yet available." };

/** Pre-launch, founder access, the provider switch and Stream's account gate. */
export async function streamAccessGate(): Promise<
  | { ok: true; config: StreamConfig; founderTest: boolean; environment: "TEST" | "PRODUCTION" }
  | { ok: false; refusal: Refusal }
> {
  const { access, mode } = await currentCheckoutAccess();
  if ((env.PRE_LAUNCH_MODE && access.kind !== "founder_test") || access.kind === "closed") {
    return {
      ok: false,
      refusal: {
        status: 503,
        body: { error: "pre_launch", message: "Saiflow is in pre-launch. Payments are not yet available." },
        reason: "pre_launch",
      },
    };
  }
  // One card provider at a time. While it is not Stream, this route starts nothing.
  if (cardProvider() !== "stream") {
    return { ok: false, refusal: { status: 503, body: UNAVAILABLE, reason: "not_active" } };
  }
  const config = streamConfig();
  if (config === null) {
    return { ok: false, refusal: { status: 503, body: UNAVAILABLE, reason: "not_configured" } };
  }
  const account = streamAccount(config.env);
  const vercelEnv = process.env.VERCEL_ENV;
  if (
    !accountAllowed(access, mode, account) ||
    // A live key only on the production deployment: elsewhere its webhook
    // and return would reach the wrong database.
    (account === "production" && !productionAccountHere(vercelEnv)) ||
    // A test key never on the production deployment: a free test payment
    // would still open a real file (lib/payments/provider). Held here too.
    (account === "test" && productionAccountHere(vercelEnv))
  ) {
    return { ok: false, refusal: { status: 503, body: UNAVAILABLE, reason: "stream_account_not_allowed" } };
  }
  return { ok: true, config, founderTest: access.kind === "founder_test", environment: streamEnvironment(config.env) };
}

const NOT_AVAILABLE: Refusal = {
  status: 400,
  body: { error: "not_available", message: "This product is not available for purchase." },
  reason: "not_available",
};

export interface SellableForStream {
  id: string;
  slug: string;
  /** The product's own shop: the only shop whose discount codes may apply. */
  shopId: string;
  shopSlug: string;
  name: string;
  price: unknown;
  /** The row's price as canonical two-decimal SAR text ("49.00"). */
  amountSar: string;
}

/** The product, if it may be sold right now, with its SAR amount. */
export async function streamSellable(
  productId: string
): Promise<{ ok: true; product: SellableForStream } | { ok: false; refusal: Refusal }> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: {
      shop: true,
      hostedAccess: { select: { accessUrl: true, instructions: true } },
      deliverables: {
        orderBy: { position: "asc" },
        select: { fileKey: true, fileScanStatus: true, fileScanKey: true },
      },
    },
  });
  if (!product) return { ok: false, refusal: { status: 404, body: { error: "Product not found" }, reason: "not_found" } };

  const availability = unsellableReason(product);
  if (
    availability === "inactive" ||
    availability === "not_approved" ||
    availability === "shop_inactive" ||
    availability === "sales_disabled"
  ) {
    return { ok: false, refusal: NOT_AVAILABLE };
  }

  const hosted = product.deliveryType === "HOSTED_ACCESS";
  if (hosted) {
    if (!Array.isArray(product.deliverables) || product.deliverables.length > 0) return { ok: false, refusal: NOT_AVAILABLE };
    if (!hostedAccessReady(product.hostedAccess)) return { ok: false, refusal: NOT_AVAILABLE };
  } else {
    if (!product.fileUrl) return { ok: false, refusal: NOT_AVAILABLE };
    const fileNotReady: Refusal = {
      status: 400,
      body: { error: "file_not_ready", message: "This product is not available for purchase. Its file has not completed safety checks." },
      reason: "file_not_ready",
    };
    // The single reviewed authority (lib/file-safety), never re-derived here.
    if (!isDeliverableSafe(product)) return { ok: false, refusal: fileNotReady };
    if (!Array.isArray(product.deliverables) || !extrasAreSafe(product.deliverables)) return { ok: false, refusal: fileNotReady };
  }

  const amountSar = canonicalAmount(product.price);
  if (amountSar === null || product.currency !== "SAR") return { ok: false, refusal: { ...NOT_AVAILABLE, reason: "price_or_currency" } };

  return {
    ok: true,
    product: {
      id: product.id,
      slug: product.slug,
      shopId: product.shopId,
      shopSlug: product.shop.slug,
      name: product.name,
      price: product.price,
      amountSar,
    },
  };
}
