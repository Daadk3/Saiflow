/**
 * Stream's webhook: POST /api/webhooks/stream
 *
 * Set in Stream's dashboard (Settings, Webhooks) with the events
 * PAYMENT_SUCCEEDED and INVOICE_COMPLETED. Its secret_key goes in
 * STREAM_WEBHOOK_SECRET.
 *
 * WHAT A WEBHOOK MAY DO. Two checks, in this order:
 *
 *   1. the signature (lib/payments/stream/verify): HMAC-SHA256 of
 *      "{t}.{raw body}" under the webhook's secret, on the bytes as received.
 *      An unsigned or wrongly signed request is refused and read no further;
 *   2. the body is then used ONLY to find which attempt to look at (the
 *      payment link id, else the invoice id). It is never evidence. The
 *      attempt is settled by lib/payments/stream/fulfil, which fetches the
 *      invoice from Stream with SaiFlow's own key and makes an Order only if
 *      that invoice is completed, in SAR, fully paid, not refunded, for
 *      exactly the attempt's amount and on the attempt's own link.
 *
 * So a replayed, reordered or invented event can at most make SaiFlow look
 * again at Stream's own records. Delivery is at least once; fulfilment is
 * idempotent (one Order per attempt and per invoice, held by the database).
 *
 * ANSWERS. 2xx when there is nothing more Stream could usefully send
 * (fulfilled, already fulfilled, not paid, not ours). 5xx only when trying
 * again later could change the outcome (Stream or the database could not be
 * reached), so Stream retries on its own schedule.
 *
 * A refund does not take the purchase back automatically: a refund event for
 * a fulfilled attempt is logged for the founder and changes nothing.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redactId } from "@/lib/redact-id";
import { streamConfig } from "@/lib/payments/stream/config";
import { StreamError, getStreamInvoice } from "@/lib/payments/stream/client";
import { decodeStreamEvent, signatureOk } from "@/lib/payments/stream/verify";
import { STREAM_SESSION_SELECT, settleStreamAttempt, streamLog, type StreamSession } from "@/lib/payments/stream/fulfil";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stream's events are small. Anything larger is not one. */
const MAX_BODY_BYTES = 64 * 1024;

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

async function attemptForLink(linkId: string): Promise<StreamSession | null> {
  return (await prisma.paymentSession.findFirst({
    where: { provider: "STREAM", providerSessionId: linkId },
    select: STREAM_SESSION_SELECT,
  })) as StreamSession | null;
}

export async function POST(req: Request) {
  const config = streamConfig();
  if (config === null || config.webhookSecret === null) {
    // Not configured here: answered as unavailable, so Stream tries again
    // after the secret is set instead of dropping a real payment's event.
    return reply(503, { error: "not_configured" });
  }

  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return reply(413, { error: "too_large" });
  if (!signatureOk(config.webhookSecret, raw, req.headers.get("x-webhook-signature"))) {
    streamLog("webhook", "warn", "rejected", { reason: "signature" });
    return reply(401, { error: "invalid_signature" });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return reply(200, { received: true, outcome: "ignored" });
  }
  const event = decodeStreamEvent(parsed);
  if (event === null) return reply(200, { received: true, outcome: "ignored" });

  try {
    let session = event.linkId !== null ? await attemptForLink(event.linkId) : null;
    if (session === null && event.linkId === null && event.invoiceId !== null) {
      // No link named: read the invoice's own link from Stream.
      const invoice = await getStreamInvoice(config, event.invoiceId);
      if (invoice !== null && invoice.paymentLinkId !== null) session = await attemptForLink(invoice.paymentLinkId);
    }
    if (session === null) {
      streamLog("webhook", "log", "ignored", { reason: "no_attempt", event: event.eventType });
      return reply(200, { received: true, outcome: "ignored" });
    }

    const ids = { session: session.id, ref: redactId(session.merchantReferenceId), event: event.eventType };
    if (/REFUND/.test(event.eventType)) {
      // Never automatic: the founder decides what a refund means for access.
      streamLog("webhook", "warn", "refund_event", ids);
    }
    const result = await settleStreamAttempt(session, event.invoiceId, "webhook");
    if (result.kind === "blocked") {
      // An attempt from the other Stream account is not this deployment's to
      // answer. Anything else (a setting to fix) is worth Stream trying again.
      return reply(result.reason === "environment" ? 200 : 500, { received: true, outcome: "blocked" });
    }
    return reply(200, { received: true, outcome: result.kind });
  } catch (error) {
    streamLog("webhook", "error", "failed", {
      event: event.eventType,
      error: error instanceof Error ? error.name : "Error",
      status: error instanceof StreamError ? (error.status ?? undefined) : undefined,
    });
    return reply(500, { error: "try_again" });
  }
}
