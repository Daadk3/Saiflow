/**
 * The checkout page's "Apply" button: what would this code make the price?
 *
 * A PREVIEW ONLY. It writes nothing, starts no attempt, counts no use, and
 * nothing it returns is ever read back by the server: the checkout routes
 * look the code up again and recompute the amount themselves from the
 * product row (lib/discounts/resolve, the same function used here).
 *
 * The body carries a product id and the code's text. Every refusal, for
 * any reason (unknown product, unknown code, another shop's code, turned
 * off, expired, used up, wrong product), is the same 400 with the same
 * body, so the endpoint cannot be used to learn which codes exist. Checks
 * are limited per address and per shop.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { SELLABLE_PRODUCT_WHERE, SELLABLE_SHOP_WHERE } from "@/lib/sellable";
import { INVALID_DISCOUNT, resolveDiscount } from "@/lib/discounts/resolve";
import { payPalConfig } from "@/lib/payments/paypal/config";
import { sarToUsd } from "@/lib/payments/paypal/convert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function invalid(): NextResponse {
  return NextResponse.json({ error: INVALID_DISCOUNT, message: "This code isn't valid." }, { status: 400 });
}

export async function POST(req: Request) {
  // Before the body is read: a limited caller learns nothing at all.
  if (!rateLimiters.discountCheck(getClientIp(req)).success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  try {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      body = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return invalid();
    }
    const productId = typeof body.productId === "string" ? body.productId.slice(0, 64) : "";
    if (!productId || typeof body.code !== "string") return invalid();

    // The same products the checkout page offers, and no others.
    const product = await prisma.product.findFirst({
      where: { id: productId, ...SELLABLE_PRODUCT_WHERE, shop: { ...SELLABLE_SHOP_WHERE } },
      select: { id: true, shopId: true, price: true, currency: true },
    });
    if (!product || product.currency !== "SAR") return invalid();

    if (!rateLimiters.discountCheckShop(product.shopId).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const resolved = await resolveDiscount({
      shopId: product.shopId,
      productId: product.id,
      price: product.price,
      rawCode: body.code,
    });
    if (resolved.kind === "invalid") return invalid();

    const { discount } = resolved;
    // For the second payment method's label only, when it is configured.
    const paypal = payPalConfig();
    const amountUsd = paypal === null ? null : sarToUsd(discount.finalAmount, paypal.sarPerUsd);
    return NextResponse.json({
      code: discount.code,
      percentOff: discount.percentOff,
      originalAmount: discount.originalAmount,
      discountAmount: discount.discountAmount,
      finalAmount: discount.finalAmount,
      currency: "SAR",
      amountUsd,
    });
  } catch (error) {
    console.error("[Discount check] unhandled", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
