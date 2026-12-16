/**
 * What a seller may ask for when creating a code. Pure, so the route and
 * the tests read one rule. Each refusal names the field, for the seller's
 * own form; none of this is ever shown to a buyer.
 */

import { MAX_USES_CEILING, normalizeCode, validPercentOff } from "@/lib/discounts/code";

export interface NewCodeInput {
  code: string;
  percentOff: number;
  productId: string | null;
  maxUses: number | null;
  expiresAt: Date | null;
}

export type NewCodeProblem = "invalid_code" | "invalid_percent" | "invalid_product" | "invalid_max_uses" | "invalid_expiry";

function blank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

export function parseNewCode(
  body: Record<string, unknown>,
  now: Date = new Date()
): { ok: true; value: NewCodeInput } | { ok: false; error: NewCodeProblem } {
  const code = normalizeCode(body.code);
  if (code === null) return { ok: false, error: "invalid_code" };

  if (!validPercentOff(body.percentOff)) return { ok: false, error: "invalid_percent" };

  let productId: string | null = null;
  if (!blank(body.productId)) {
    if (typeof body.productId !== "string" || body.productId.length > 64) return { ok: false, error: "invalid_product" };
    productId = body.productId;
  }

  let maxUses: number | null = null;
  if (!blank(body.maxUses)) {
    const n = body.maxUses;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_USES_CEILING) {
      return { ok: false, error: "invalid_max_uses" };
    }
    maxUses = n;
  }

  let expiresAt: Date | null = null;
  if (!blank(body.expiresAt)) {
    if (typeof body.expiresAt !== "string" || body.expiresAt.length > 40) return { ok: false, error: "invalid_expiry" };
    const parsed = new Date(body.expiresAt);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= now.getTime()) return { ok: false, error: "invalid_expiry" };
    expiresAt = parsed;
  }

  return { ok: true, value: { code, percentOff: body.percentOff, productId, maxUses, expiresAt } };
}
