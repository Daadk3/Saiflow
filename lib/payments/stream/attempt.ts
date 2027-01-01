import { timingSafeEqual } from "node:crypto";
import { canonicalAmount } from "@/lib/payments/geidea/callback";
import { PENDING_WINDOW_MS } from "@/lib/checkout/attempt";

/**
 * One current Stream attempt per browser and product.
 *
 * Every attempt is its own Stream payment link, and every link can take
 * money once. So a reload, a second tab or a second press of "pay" must not
 * mint a second link while the first could still be paid. The browser's
 * checkout bearer (lib/checkout/attempt: the same HttpOnly cookie the Geidea
 * flow uses) says whose attempt to look at, and the database's unique
 * `currentAttemptKey` holds "one" when requests race.
 *
 * The key carries a "stream:" prefix, so a Stream attempt and a Geidea
 * attempt never stand in for each other.
 *
 * WHAT HAPPENS TO AN ATTEMPT THAT ALREADY EXISTS (`decideStream`):
 *
 *   paid        it made an Order: its status page, never a new payment;
 *   confirming  marked paid, Order not visible yet: its status page;
 *   pending     another request from this browser is creating it right now;
 *   unstarted   no link was ever stored for it, so nothing can pay it: it
 *               is released and a new attempt starts;
 *   resume      same product, amount, currency, account and discount code,
 *               and the link has time left: the same link again;
 *   settle      the link ran out, or the terms changed (a discount code was
 *               added, say). Stream is asked, and the route acts on the
 *               answer: paid means the Order is made now; unpaid means the
 *               link is switched off at Stream first and only then is the
 *               attempt released for a new one;
 *   open        anything this code does not recognise: its status page.
 *
 * NOTHING HERE TRUSTS THE BROWSER for money or for an outcome. The bearer
 * only identifies; every value compared is the server's own.
 */

/** How long a Stream payment link stays payable. */
export const LINK_LIFETIME_MS = 30 * 60 * 1000;
/** A link is handed out again only while the buyer still has this long to pay. */
export const RESUME_MARGIN_MS = 3 * 60 * 1000;

/** Recorded when a link was switched off at Stream and its attempt replaced. */
export const SUPERSEDED_LINK = "superseded_link";

export function streamAttemptKey(tokenHash: string, productId: string): string {
  return `stream:${tokenHash}:${productId}`;
}

export interface StreamAttempt {
  clientTokenHash: string | null;
  productId: string;
  provider: string;
  environment: string;
  amount: unknown;
  currency: string;
  status: string;
  providerSessionId: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  order: { id: string } | null;
  discountCodeId?: string | null;
}

export interface StreamExpected {
  tokenHash: string;
  productId: string;
  environment: "TEST" | "PRODUCTION";
  /** Canonical two-decimal SAR text: the row's price, less a valid code. */
  amount: string;
  currency: string;
  discountCodeId?: string | null;
}

export type StreamDecision =
  | { kind: "paid" }
  | { kind: "confirming" }
  | { kind: "pending" }
  | { kind: "unstarted" }
  | { kind: "resume"; linkId: string }
  | { kind: "settle"; linkId: string }
  | { kind: "open" };

function sameHash(a: string | null, b: string): boolean {
  if (a === null || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function decideStream(attempt: StreamAttempt, expected: StreamExpected, now: Date): StreamDecision {
  if (attempt.provider !== "STREAM") return { kind: "open" };
  if (!sameHash(attempt.clientTokenHash, expected.tokenHash) || attempt.productId !== expected.productId) {
    return { kind: "open" };
  }
  // The Order is the only proof of payment.
  if (attempt.order !== null) return { kind: "paid" };
  if (attempt.status === "PAID") return { kind: "confirming" };

  const linkId = typeof attempt.providerSessionId === "string" && attempt.providerSessionId.length > 0 ? attempt.providerSessionId : null;
  if (linkId === null) {
    // The route stores the link id before any reply carries its address, so
    // no browser can hold a link for this attempt.
    if (attempt.status === "CREATED") {
      return now.getTime() - attempt.createdAt.getTime() < PENDING_WINDOW_MS ? { kind: "pending" } : { kind: "unstarted" };
    }
    if (attempt.status === "FAILED") return { kind: "unstarted" };
    return { kind: "open" };
  }

  if (!["SESSION_CREATED", "FAILED", "CANCELLED", "EXPIRED"].includes(attempt.status)) return { kind: "open" };
  // An attempt made against another Stream account cannot be asked about
  // with this deployment's key. It is shown, never replaced.
  if (attempt.environment !== expected.environment) return { kind: "open" };

  const sameTerms =
    attempt.currency === expected.currency &&
    canonicalAmount(attempt.amount) === expected.amount &&
    (attempt.discountCodeId ?? null) === (expected.discountCodeId ?? null);
  const timeLeft = attempt.expiresAt !== null && attempt.expiresAt.getTime() - now.getTime() > RESUME_MARGIN_MS;
  if (attempt.status === "SESSION_CREATED" && sameTerms && timeLeft) return { kind: "resume", linkId };
  return { kind: "settle", linkId };
}
