/**
 * A discount code at the moment an attempt becomes an Order.
 *
 * Both fulfilment transactions (the card callback and PayPal's capture /
 * webhook) call these two, inside the transaction that claims the attempt
 * and creates the Order. That is the only place `usedCount` ever goes up:
 * applying a code, starting a checkout, a declined card and an abandoned
 * session count nothing. The claim lets exactly one caller through, and a
 * failed Order insert rolls the whole transaction back, so one paid attempt
 * counts exactly one use however many times the provider reports it.
 *
 * A paid attempt is always honoured, even if the code was turned off,
 * expired or reached its limit while the buyer was paying: the buyer has
 * already been charged the discounted amount. So `usedCount` can pass
 * `maxUses` by the few attempts that were in flight when the limit was hit.
 */

import type { Prisma } from "@prisma/client";

export const DISCOUNT_SESSION_SELECT = {
  discountCodeId: true,
  originalAmount: true,
  discountAmount: true,
} as const;

export interface SessionDiscount {
  discountCodeId?: string | null;
  originalAmount?: unknown;
  discountAmount?: unknown;
}

/** The Order's discount columns, copied from the attempt. Empty at full price. */
export function orderDiscountFields(session: SessionDiscount): {
  discountCodeId?: string;
  originalAmount?: Prisma.Decimal | string;
  discountAmount?: Prisma.Decimal | string;
} {
  if (!session.discountCodeId || session.originalAmount == null || session.discountAmount == null) return {};
  return {
    discountCodeId: session.discountCodeId,
    originalAmount: session.originalAmount as Prisma.Decimal | string,
    discountAmount: session.discountAmount as Prisma.Decimal | string,
  };
}

/** One confirmed payment, one use. Call only after the attempt was claimed, in the same transaction. */
export async function countDiscountUse(
  tx: { discountCode: { updateMany(args: { where: { id: string }; data: { usedCount: { increment: number } } }): Promise<unknown> } },
  session: SessionDiscount
): Promise<void> {
  if (!session.discountCodeId) return;
  await tx.discountCode.updateMany({
    where: { id: session.discountCodeId },
    data: { usedCount: { increment: 1 } },
  });
}
