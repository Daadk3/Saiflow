import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * What Stream's own records must say before SaiFlow calls an attempt paid,
 * and how a webhook proves it came from Stream. Pure: no network, no
 * database, no environment.
 *
 * NOTHING A BROWSER OR A WEBHOOK BODY SAYS IS A PAYMENT. The buyer's return
 * address and the webhook only tell SaiFlow to go and look. The decision is
 * made from an invoice SaiFlow fetched itself, with its own key, and that
 * invoice must be for this attempt's own payment link, completed, in SAR,
 * for exactly the attempt's amount, fully paid and not refunded.
 */

export const STREAM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isStreamId(value: unknown): value is string {
  return typeof value === "string" && STREAM_UUID.test(value);
}

/**
 * Stream states money as decimal text in riyals ("49.00", sometimes "49").
 * Whole halalas, or NaN when the value is missing or not a plain amount, so
 * a missing amount can never read as zero.
 */
export function halalas(value: unknown): number {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  const match = /^(\d{1,9})(?:\.(\d{1,2})0*)?$/.exec(text);
  if (!match) return Number.NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export interface StreamInvoicePayment {
  currentStatus: string;
  amountRefunded: string | null;
}

/** An invoice as SaiFlow reads it from `GET /invoices/{id}` (lib/payments/stream/client). */
export interface StreamInvoiceView {
  id: string;
  status: string;
  currency: string;
  paymentLinkId: string | null;
  totalAmount: string | null;
  paidAmount: string | null;
  remainingAmount: string | null;
  payments: StreamInvoicePayment[];
}

export interface PaidExpectation {
  /** The attempt's own Stream payment link. */
  linkId: string;
  /** The attempt's amount as canonical two-decimal SAR text ("49.00"). */
  amountSar: string;
}

export type PaidVerdict = { kind: "paid" } | { kind: "unpaid"; reason: string };

/**
 * Paid only if Stream says the invoice is completed AND it belongs to this
 * attempt's link AND the full amount came in and stayed in. A refund does
 * not change the invoice's status, so refunds are read from its payments.
 */
export function paidVerdict(invoice: StreamInvoiceView | null, expected: PaidExpectation): PaidVerdict {
  if (invoice === null) return { kind: "unpaid", reason: "no_invoice" };
  const due = halalas(expected.amountSar);
  if (!Number.isFinite(due) || due <= 0) return { kind: "unpaid", reason: "expected_amount" };
  if (invoice.status !== "COMPLETED") return { kind: "unpaid", reason: "status" };
  if (invoice.currency !== "SAR") return { kind: "unpaid", reason: "currency" };
  if (invoice.paymentLinkId === null || invoice.paymentLinkId.toLowerCase() !== expected.linkId.toLowerCase()) {
    return { kind: "unpaid", reason: "link" };
  }
  if (halalas(invoice.totalAmount) !== due) return { kind: "unpaid", reason: "total_amount" };
  if (halalas(invoice.paidAmount) !== due) return { kind: "unpaid", reason: "paid_amount" };
  if (halalas(invoice.remainingAmount) !== 0) return { kind: "unpaid", reason: "remaining_amount" };
  const refunded = invoice.payments.some(
    (payment) => /REFUNDED$/.test(payment.currentStatus) || halalas(payment.amountRefunded ?? "0") > 0 || Number.isNaN(halalas(payment.amountRefunded ?? "0"))
  );
  if (refunded) return { kind: "unpaid", reason: "refunded" };
  return { kind: "paid" };
}

/**
 * Stream signs every webhook: header `X-Webhook-Signature: t=TIMESTAMP,v1=HEX`,
 * where HEX is HMAC-SHA256 of "{t}.{raw body}" under the webhook's secret_key.
 * Checked on the raw bytes as received, in constant time.
 */
export function signatureOk(secret: string, rawBody: string, header: string | null): boolean {
  if (secret.length === 0 || typeof header !== "string" || header.length > 512) return false;
  const parts = new Map<string, string>();
  for (const piece of header.split(",")) {
    const eq = piece.indexOf("=");
    if (eq === -1) continue;
    parts.set(piece.slice(0, eq).trim(), piece.slice(eq + 1).trim());
  }
  const timestamp = parts.get("t");
  const signature = parts.get("v1");
  if (!timestamp || !/^\d{1,20}$/.test(timestamp)) return false;
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const want = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest();
  return timingSafeEqual(want, Buffer.from(signature, "hex"));
}

export interface StreamEventView {
  /** Short, letters and underscores only: safe to log. */
  eventType: string;
  /** Hints only. Both are re-checked against Stream's own records. */
  linkId: string | null;
  invoiceId: string | null;
}

function idAt(value: unknown, key: string): string | null {
  if (typeof value !== "object" || value === null) return null;
  const inner = (value as Record<string, unknown>)[key];
  if (typeof inner !== "object" || inner === null) return null;
  const id = (inner as Record<string, unknown>).id;
  return isStreamId(id) ? id : null;
}

/** The three things SaiFlow reads from a webhook body, or null when it is not an event. */
export function decodeStreamEvent(body: unknown): StreamEventView | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  if (typeof record.event_type !== "string") return null;
  const eventType = record.event_type.replace(/[^A-Za-z_]/g, "").slice(0, 64);
  if (eventType.length === 0) return null;
  let invoiceId = idAt(record.data, "invoice");
  if (invoiceId === null && record.entity_type === "INVOICE" && isStreamId(record.entity_id)) invoiceId = record.entity_id;
  return { eventType, linkId: idAt(record.data, "payment_link"), invoiceId };
}
