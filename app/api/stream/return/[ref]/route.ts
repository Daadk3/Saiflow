/**
 * Where Stream sends the buyer after a payment: GET /api/stream/return/<ref>
 *
 * THE RETURN PROVES NOTHING. Anyone can open this address, and whatever
 * Stream adds to it (status, invoice_id) is only a hint. So this route asks
 * Stream itself whether the attempt behind the reference was paid
 * (lib/payments/stream/fulfil), makes the Order if and only if Stream's own
 * invoice says so, and then sends the buyer to SaiFlow's status page, which
 * reads SaiFlow's own rows as it always has.
 *
 * It exists beside the webhook so the buyer does not wait on it: whichever
 * of the two gets there first fulfils, and the other finds it done. Opening
 * the address again, or a crawler opening it, changes nothing.
 *
 * A payment can be approved a moment before Stream marks its invoice
 * completed, so an unpaid answer is asked again twice, briefly, before the
 * buyer is sent on to the status page.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { redactId } from "@/lib/redact-id";
import { isMerchantReference } from "@/lib/payments/payment-status";
import { isStreamId } from "@/lib/payments/stream/verify";
import { STREAM_SESSION_SELECT, settleStreamAttempt, streamLog, type StreamSession } from "@/lib/payments/stream/fulfil";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RECHECK_DELAYS_MS = [1500, 2500];

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(req: Request, context: { params: Promise<{ ref: string }> }) {
  const { ref } = await context.params;
  const url = new URL(req.url);
  if (!isMerchantReference(ref)) {
    return NextResponse.redirect(new URL("/", url), 303);
  }
  const statusPage = new URL(`/success?ref=${encodeURIComponent(ref)}`, url);
  if (!rateLimiters.api(getClientIp(req)).success) {
    return NextResponse.redirect(statusPage, 303);
  }

  try {
    const session = (await prisma.paymentSession.findUnique({
      where: { merchantReferenceId: ref },
      select: STREAM_SESSION_SELECT,
    })) as StreamSession | null;
    if (session !== null && session.provider === "STREAM" && session.order === null) {
      const hinted = url.searchParams.get("invoice_id");
      const hint = isStreamId(hinted) ? hinted : null;
      // Stream says "failed" when the card was declined: nothing to wait for.
      const declined = url.searchParams.get("status") === "failed";
      for (let tries = 0; ; tries += 1) {
        const result = await settleStreamAttempt(session, hint, "return");
        if (result.kind !== "unpaid" || declined || tries >= RECHECK_DELAYS_MS.length) break;
        await wait(RECHECK_DELAYS_MS[tries]);
      }
    }
  } catch (error) {
    // The status page still tells the truth from SaiFlow's own rows, and
    // the webhook will fulfil a paid attempt.
    streamLog("return", "warn", "settle_failed", { ref: redactId(ref), error: error instanceof Error ? error.name : "Error" });
  }
  return NextResponse.redirect(statusPage, 303);
}
