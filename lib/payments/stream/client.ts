import { createHash } from "node:crypto";
import { STREAM_API_BASE, type StreamConfig } from "@/lib/payments/stream/config";
import {
  isStreamId,
  paidVerdict,
  type PaidExpectation,
  type StreamInvoiceView,
} from "@/lib/payments/stream/verify";

/**
 * The few Stream (streampay.sa) API calls SaiFlow makes, and strict readers
 * for the answers. Docs: https://docs.streampay.sa
 *
 * ONE ADDRESS, FIXED. Test and live share it; the key decides. The key pair
 * goes in `x-api-key` as base64("key:secret") and is sent nowhere else.
 *
 * NO CALL IS EVER RETRIED HERE. Stream has no idempotency key, so a repeated
 * "create" could make a second product or a second payable link. A failed
 * call is reported to the caller once, and the caller closes the attempt.
 *
 * NOTHING SECRET IS LOGGED OR THROWN. A StreamError carries a status and
 * Stream's short error code, never a body, a URL or a header.
 */

const TIMEOUT_MS = 15_000;

export class StreamError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  constructor(status: number | null, code: string | null) {
    super(`stream request failed${status === null ? "" : ` (${status})`}`);
    this.name = "StreamError";
    this.status = status;
    this.code = code;
  }
}

function authHeader(config: StreamConfig): string {
  return Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64");
}

/** Stream's own short code ("INVALID_PARAMETERS"), bounded and plain, or null. */
function errorCode(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as Record<string, unknown>).error;
  if (typeof error !== "object" || error === null) return null;
  const code = (error as Record<string, unknown>).code;
  return typeof code === "string" ? code.replace(/[^A-Za-z0-9_]/g, "").slice(0, 48) || null : null;
}

async function call(config: StreamConfig, method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${STREAM_API_BASE}${path}`, {
      method,
      headers: {
        "x-api-key": authHeader(config),
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    throw new StreamError(null, "NETWORK");
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  if (!response.ok) throw new StreamError(response.status, errorCode(parsed));
  return parsed;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

// ── Which account the key belongs to ──────────────────────────────────

/** True for a sandbox key, false for a live key, null when Stream's answer does not say. */
export function decodeSandbox(body: unknown): boolean | null {
  const organization = record(record(body)?.organization);
  return organization !== null && typeof organization.sandbox === "boolean" ? organization.sandbox : null;
}

let verifiedMode: string | null = null;

/**
 * Whether the configured key really is the kind STREAM_ENV says it is,
 * according to Stream itself. Asked once per running process and remembered
 * only when the answer was yes; a no, or no answer, is asked again next time.
 * The memory is a hash, never the key.
 */
export async function verifyStreamMode(config: StreamConfig): Promise<boolean> {
  const fingerprint = createHash("sha256").update(`${config.env}\n${config.apiKey}\n${config.apiSecret}`).digest("hex");
  if (verifiedMode === fingerprint) return true;
  const sandbox = decodeSandbox(await call(config, "GET", "/me"));
  if (sandbox === null) return false;
  const matches = sandbox === (config.env === "test");
  if (matches) verifiedMode = fingerprint;
  return matches;
}

/** For tests only: forget a remembered answer. */
export function resetVerifiedStreamMode(): void {
  verifiedMode = null;
}

// ── Products and payment links ────────────────────────────────────────

/**
 * A one-off Stream product at exactly this SAR amount. Stream has no way to
 * put a bare amount on a payment link: a link sells products. One is made
 * per attempt, so the price is always the attempt's own (a discount code
 * changes it) and never a stale one.
 */
export async function createStreamProduct(config: StreamConfig, input: { name: string; amountSar: string }): Promise<string> {
  const body = await call(config, "POST", "/products", {
    name: input.name.slice(0, 160),
    type: "ONE_OFF",
    prices: [{ currency: "SAR", amount: input.amountSar }],
  });
  const id = record(body)?.id;
  if (!isStreamId(id)) throw new StreamError(null, "MALFORMED_PRODUCT");
  return id;
}

export interface StreamLinkView {
  id: string;
  /** Where the buyer pays. Always https. */
  url: string;
  status: string;
  currency: string | null;
  amount: string | null;
}

export function decodeStreamLink(body: unknown): StreamLinkView | null {
  const link = record(body);
  if (link === null || !isStreamId(link.id) || typeof link.url !== "string" || typeof link.status !== "string") return null;
  let url: URL;
  try {
    url = new URL(link.url);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || link.url.length > 2000) return null;
  return {
    id: link.id,
    url: url.toString(),
    status: link.status.slice(0, 32),
    currency: typeof link.currency === "string" ? link.currency : null,
    amount: text(link.amount),
  };
}

export interface CreateLinkInput {
  name: string;
  productId: string;
  /** SaiFlow's own reference, echoed back in webhooks. A hint only, never trusted. */
  merchantReferenceId: string;
  successUrl: string;
  failureUrl: string;
  validUntil: Date;
}

/** A payment link that can be paid exactly once, in SAR, until `validUntil`. */
export async function createStreamLink(config: StreamConfig, input: CreateLinkInput): Promise<StreamLinkView> {
  const body = await call(config, "POST", "/payment_links", {
    name: input.name.slice(0, 512),
    items: [{ product_id: input.productId, quantity: 1 }],
    currency: "SAR",
    max_number_of_payments: 1,
    contact_information_type: "EMAIL",
    valid_until: input.validUntil.toISOString(),
    success_redirect_url: input.successUrl,
    failure_redirect_url: input.failureUrl,
    custom_metadata: { saiflow_ref: input.merchantReferenceId },
  });
  const link = decodeStreamLink(body);
  if (link === null) throw new StreamError(null, "MALFORMED_LINK");
  return link;
}

export async function getStreamLink(config: StreamConfig, linkId: string): Promise<StreamLinkView> {
  if (!isStreamId(linkId)) throw new StreamError(null, "BAD_LINK_ID");
  const link = decodeStreamLink(await call(config, "GET", `/payment_links/${linkId}`));
  if (link === null) throw new StreamError(null, "MALFORMED_LINK");
  return link;
}

/** Stop a link taking new payments. Safe to repeat: it sets a state, it creates nothing. */
export async function deactivateStreamLink(config: StreamConfig, linkId: string): Promise<void> {
  if (!isStreamId(linkId)) throw new StreamError(null, "BAD_LINK_ID");
  await call(config, "PATCH", `/payment_links/${linkId}/status`, { status: "INACTIVE" });
}

// ── Invoices ──────────────────────────────────────────────────────────

export function decodeStreamInvoice(body: unknown): StreamInvoiceView | null {
  const invoice = record(body);
  if (invoice === null || !isStreamId(invoice.id) || typeof invoice.status !== "string" || typeof invoice.currency !== "string") {
    return null;
  }
  // A missing payments list is not "no refunds": the invoice is unreadable.
  if (!Array.isArray(invoice.payments)) return null;
  const payments = [];
  for (const entry of invoice.payments) {
    const payment = record(entry);
    if (payment === null || typeof payment.current_status !== "string") return null;
    payments.push({ currentStatus: payment.current_status, amountRefunded: text(payment.amount_refunded) });
  }
  return {
    id: invoice.id,
    status: invoice.status,
    currency: invoice.currency,
    paymentLinkId: isStreamId(invoice.payment_link_id) ? invoice.payment_link_id : null,
    totalAmount: text(invoice.total_amount),
    paidAmount: text(invoice.paid_amount),
    remainingAmount: text(invoice.remaining_amount),
    payments,
  };
}

/** One invoice by id, or null when Stream has none under that id. */
export async function getStreamInvoice(config: StreamConfig, invoiceId: string): Promise<StreamInvoiceView | null> {
  if (!isStreamId(invoiceId)) return null;
  let body: unknown;
  try {
    body = await call(config, "GET", `/invoices/${invoiceId}`);
  } catch (error) {
    if (error instanceof StreamError && (error.status === 404 || error.status === 422)) return null;
    throw error;
  }
  return decodeStreamInvoice(body);
}

/** Ids of the completed invoices Stream lists for one payment link. A one-payment link has at most one. */
async function completedInvoiceIds(config: StreamConfig, linkId: string): Promise<string[]> {
  const body = await call(config, "GET", `/invoices?payment_link_id=${encodeURIComponent(linkId)}&limit=100`);
  const data = record(body)?.data;
  if (!Array.isArray(data)) throw new StreamError(null, "MALFORMED_INVOICE_LIST");
  const ids: string[] = [];
  for (const entry of data) {
    const item = record(entry);
    if (item !== null && item.status === "COMPLETED" && isStreamId(item.id)) ids.push(item.id);
  }
  return ids;
}

/**
 * The invoice that pays this attempt, fetched from Stream, or null.
 *
 * `hintInvoiceId` is whatever the buyer's return address or a webhook named.
 * It is only a place to look first: the invoice is fetched with SaiFlow's
 * own key and must pass `paidVerdict` for this attempt's own link. Then
 * Stream's own list for the link is read, so a missing or wrong hint changes
 * nothing.
 */
export async function findPaidStreamInvoice(
  config: StreamConfig,
  expected: PaidExpectation,
  hintInvoiceId: string | null
): Promise<StreamInvoiceView | null> {
  if (!isStreamId(expected.linkId)) return null;
  if (hintInvoiceId !== null && isStreamId(hintInvoiceId)) {
    const hinted = await getStreamInvoice(config, hintInvoiceId);
    if (paidVerdict(hinted, expected).kind === "paid") return hinted;
  }
  for (const id of await completedInvoiceIds(config, expected.linkId)) {
    if (id === hintInvoiceId) continue;
    const invoice = await getStreamInvoice(config, id);
    if (paidVerdict(invoice, expected).kind === "paid") return invoice;
  }
  return null;
}
