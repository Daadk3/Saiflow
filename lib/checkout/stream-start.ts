/**
 * The Stream checkout button's decisions, without React and without a
 * browser. Stream is a hosted page, so there is little to decide: ask the
 * server for this browser's payment link and go there.
 *
 * NOTHING HERE IS PAYMENT AUTHORITY. The page sends only which product, the
 * receipt address, the buyer's name and a discount code's text. The server
 * sets the amount, and only SaiFlow's status page, from SaiFlow's own rows,
 * says whether anything was paid.
 *
 * ONE ASKER AT A TIME, UNDER ONE IDENTITY, exactly as for the embedded form
 * (lib/checkout/dropin-controller): every request runs under the lock all of
 * this browser's tabs share, from the first request through the identity and
 * the one retry that creates or resumes the link. Without that lock nothing
 * is sent at all.
 */

import { CHECKOUT_LOCK } from "@/lib/checkout/dropin-controller";
import { identityRequired, startProblemFor, type StartProblem } from "@/lib/checkout/embedded";
import type { LockOutcome } from "@/lib/checkout/tab-lock";

export const STREAM_CHECKOUT_URL = "/api/checkout/stream";

export interface StreamStartHost {
  post(url: string, body: unknown): Promise<{ ok: boolean; status: number; body: unknown }>;
  withLock<T>(name: string, task: () => Promise<T>): Promise<LockOutcome<T>>;
}

export interface StreamStartInput {
  productId: string;
  buyerEmail: string;
  buyerName: string;
  discountCode: string | null;
}

export type StreamStartOutcome =
  /** Stream's hosted payment page for this browser's attempt. */
  | { kind: "pay"; url: string }
  /** This browser already has an attempt that is paid, or might be: its status page. */
  | { kind: "status"; path: string }
  /** The code was refused; nothing was started. */
  | { kind: "invalid_discount" }
  | { kind: "problem"; problem: StartProblem };

const STATUS_PATH = /^\/success\?ref=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function field(body: unknown, key: string): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[key] : undefined;
}

/** Only an https address is ever navigated to. */
export function payUrlFrom(body: unknown): string | null {
  const value = field(body, "url");
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** Only SaiFlow's own status page, by a well-formed reference. */
export function statusPathFrom(body: unknown): string | null {
  const value = field(body, "statusPath");
  return typeof value === "string" && STATUS_PATH.test(value) ? value : null;
}

export async function startStreamCheckout(host: StreamStartHost, input: StreamStartInput): Promise<StreamStartOutcome> {
  const payload = {
    productId: input.productId,
    buyerEmail: input.buyerEmail,
    buyerName: input.buyerName,
    ...(input.discountCode !== null ? { discountCode: input.discountCode } : {}),
  };
  let outcome: LockOutcome<{ ok: boolean; status: number; body: unknown }>;
  try {
    outcome = await host.withLock(CHECKOUT_LOCK, async () => {
      const first = await host.post(STREAM_CHECKOUT_URL, payload);
      // Issued this browser's identity, and nothing was started. Asked once more, under the same lock.
      if (identityRequired(first.status, first.body)) return host.post(STREAM_CHECKOUT_URL, payload);
      return first;
    });
  } catch {
    return { kind: "problem", problem: "service" };
  }
  if (!outcome.held) return { kind: "problem", problem: "lock_unavailable" };
  const reply = outcome.value;

  if (reply.ok) {
    const url = payUrlFrom(reply.body);
    return url !== null ? { kind: "pay", url } : { kind: "problem", problem: "service" };
  }
  if (reply.status === 409) {
    const path = statusPathFrom(reply.body);
    // Another request of this browser is creating the attempt right now: try again shortly.
    return path !== null ? { kind: "status", path } : { kind: "problem", problem: "service" };
  }
  if (reply.status === 400 && field(reply.body, "error") === "invalid_discount") return { kind: "invalid_discount" };
  return { kind: "problem", problem: startProblemFor(reply.status) };
}
