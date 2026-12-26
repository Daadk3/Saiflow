/**
 * Discount codes: the rules, with no database and no framework.
 *
 * A code takes a whole percentage off one product's price. Everything here
 * is integer arithmetic in halalas, like lib/pricing, and nothing the
 * browser sends is ever an amount: the browser contributes the code's text
 * and nothing else.
 *
 * THE ROUNDING RULE, the only one: the discount is `percentOff` percent of
 * the full price in halalas, rounded HALF UP to the nearest halala, and the
 * buyer pays the exact remainder. So full price = discount + amount paid
 * holds to the halala for every price, and nothing is rounded twice.
 *
 *   100.00 SAR, 15% → 15.00 off, 85.00 paid
 *    19.99 SAR, 15% →  3.00 off, 16.99 paid   (299.85 halalas rounds up)
 *     0.50 SAR, 25% →  0.13 off,  0.37 paid   (12.5 halalas rounds up)
 *
 * A code that leaves nothing to pay (100%, or a tiny price) is refused
 * rather than sent to a payment provider as a zero amount: SaiFlow has no
 * free-order flow, and no provider accepts a charge of zero.
 */

/** What a seller may type, after trimming and uppercasing. */
export const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const MAX_CODE_INPUT_LENGTH = 64;

/** Percentages a seller may create. 100 is refused: it would leave nothing to pay. */
export const MIN_PERCENT_OFF = 1;
export const MAX_PERCENT_OFF = 99;

export const MAX_USES_CEILING = 1_000_000;

/**
 * A code as stored and compared: trimmed, uppercase, 3 to 32 characters of
 * A-Z, 0-9, dash and underscore. Null for anything else, so nothing odd
 * ever reaches a query.
 */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > MAX_CODE_INPUT_LENGTH) return null;
  const code = input.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/** Whether the request carries a code at all. Blank means "no code", not "bad code". */
export function hasCode(input: unknown): boolean {
  return typeof input === "string" ? input.trim().length > 0 : input !== undefined && input !== null;
}

export function validPercentOff(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_PERCENT_OFF && value <= MAX_PERCENT_OFF;
}

export interface DiscountSplit {
  originalHalalas: number;
  discountHalalas: number;
  finalHalalas: number;
}

/** The price after `percentOff`. Integers in, integers out, and the sum holds exactly. */
export function applyPercentOff(originalHalalas: number, percentOff: number): DiscountSplit {
  if (!Number.isSafeInteger(originalHalalas) || originalHalalas < 0) {
    throw new RangeError("price must be a non-negative integer count of halalas");
  }
  if (!Number.isInteger(percentOff) || percentOff < 1 || percentOff > 100) {
    throw new RangeError("percentOff must be a whole number from 1 to 100");
  }
  const discountHalalas = Math.floor((originalHalalas * percentOff + 50) / 100);
  return { originalHalalas, discountHalalas, finalHalalas: originalHalalas - discountHalalas };
}

/** A stored code, as the validity rule reads it. */
export interface CodeRow {
  shopId: string;
  productId: string | null;
  percentOff: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: Date | null;
  active: boolean;
}

export type CodeProblem = "wrong_shop" | "inactive" | "expired" | "used_up" | "wrong_product";

/**
 * Why this code cannot be used for this product right now, or null.
 *
 * The shop is checked here as well as in the query that loaded the row, so
 * a code can never lower another shop's price even if a caller loaded it
 * some other way. Internal only: a buyer is told one generic thing.
 */
export function codeProblem(
  row: CodeRow,
  target: { shopId: string; productId: string },
  now: Date
): CodeProblem | null {
  if (row.shopId !== target.shopId) return "wrong_shop";
  if (!row.active) return "inactive";
  if (row.expiresAt !== null && now.getTime() >= row.expiresAt.getTime()) return "expired";
  if (row.maxUses !== null && row.usedCount >= row.maxUses) return "used_up";
  if (row.productId !== null && row.productId !== target.productId) return "wrong_product";
  return null;
}
