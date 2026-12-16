/**
 * One code, one product, one answer: the amount the server will charge.
 *
 * Every payment path (the card checkout route, the PayPal create-order
 * route) and the checkout page's "Apply" preview call this, so the three
 * cannot disagree. The caller supplies the product row's own shop, id and
 * price; the browser supplies only the code's text.
 *
 * The code is looked up by (shopId, code), the table's unique key, so a
 * code from another shop is simply not found.
 */

import { prisma } from "@/lib/prisma";
import { fromHalalas, parseMoney } from "@/lib/pricing";
import { canonicalAmount } from "@/lib/payments/geidea/callback";
import { applyPercentOff, codeProblem, normalizeCode, type CodeProblem } from "@/lib/discounts/code";

export interface AppliedDiscount {
  codeId: string;
  code: string;
  percentOff: number;
  /** Canonical two-decimal SAR strings. original = discount + final, exactly. */
  originalAmount: string;
  discountAmount: string;
  finalAmount: string;
}

export type DiscountRefusal = "format" | "not_found" | "price" | "nothing_to_pay" | CodeProblem;

export type DiscountResult =
  | { kind: "applied"; discount: AppliedDiscount }
  /** `reason` is for logs and tests only. A buyer is never told which. */
  | { kind: "invalid"; reason: DiscountRefusal };

/** The one error code every caller returns for any refused code. */
export const INVALID_DISCOUNT = "invalid_discount";

export async function resolveDiscount(input: {
  shopId: string;
  productId: string;
  /** The product row's price. Never a value from the request. */
  price: unknown;
  rawCode: unknown;
  now?: Date;
}): Promise<DiscountResult> {
  const code = normalizeCode(input.rawCode);
  if (code === null) return { kind: "invalid", reason: "format" };

  const row = await prisma.discountCode.findUnique({
    where: { shopId_code: { shopId: input.shopId, code } },
    select: {
      id: true,
      shopId: true,
      code: true,
      percentOff: true,
      productId: true,
      maxUses: true,
      usedCount: true,
      expiresAt: true,
      active: true,
    },
  });
  if (!row) return { kind: "invalid", reason: "not_found" };

  const problem = codeProblem(row, { shopId: input.shopId, productId: input.productId }, input.now ?? new Date());
  if (problem !== null) return { kind: "invalid", reason: problem };

  const originalHalalas = parseMoney(canonicalAmount(input.price));
  if (originalHalalas === null) return { kind: "invalid", reason: "price" };
  if (!Number.isInteger(row.percentOff) || row.percentOff < 1 || row.percentOff > 100) {
    return { kind: "invalid", reason: "inactive" };
  }
  const split = applyPercentOff(originalHalalas, row.percentOff);
  // The same canonical rendering the provider request, the signature and the
  // callback comparison use. It refuses zero, which is exactly the 100% (or
  // tiny-price) case: there is no free-order flow to send it to.
  const finalAmount = canonicalAmount(fromHalalas(split.finalHalalas));
  const originalAmount = canonicalAmount(fromHalalas(split.originalHalalas));
  if (finalAmount === null || originalAmount === null || split.finalHalalas <= 0) {
    return { kind: "invalid", reason: "nothing_to_pay" };
  }
  return {
    kind: "applied",
    discount: {
      codeId: row.id,
      code: row.code,
      percentOff: row.percentOff,
      originalAmount,
      discountAmount: fromHalalas(split.discountHalalas),
      finalAmount,
    },
  };
}

/** What an attempt row records about its discount; all null at full price. */
export function attemptDiscountFields(discount: AppliedDiscount | null) {
  return discount === null
    ? {}
    : {
        discountCodeId: discount.codeId,
        originalAmount: discount.originalAmount,
        discountAmount: discount.discountAmount,
      };
}
