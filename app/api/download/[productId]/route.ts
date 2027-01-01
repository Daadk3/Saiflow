import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { authOptions } from "../../auth/authOptions";
import { verifyReceiptToken, withinReceiptWindow } from "@/lib/download-links";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { isDeliverableSafe } from "@/lib/file-safety";
import { escapeHtml, extrasAreSafe } from "@/lib/product-deliverables";
import { isMerchantReference } from "@/lib/payments/payment-status";
import { redactId } from "@/lib/redact-id";
import { createDeliveryUrl, MAX_DELIVERY_TTL_SECONDS } from "@/lib/storage/provider";
import { DOCX_DOWNLOAD_TYPE, docxContentDisposition, docxDownloadName } from "@/lib/docx-download";
import { TXT_DOWNLOAD_TYPE, txtContentDisposition, txtDownloadName } from "@/lib/txt-download";
import { XLSX_DOWNLOAD_TYPE, xlsxContentDisposition, xlsxDownloadName } from "@/lib/xlsx-download";

/**
 * Buyer delivery — the last gate, and the only one where bytes actually move.
 *
 * Two independent conditions, both required, in this order:
 *
 *   1. PROOF OF PURCHASE. Orders are written only by signature-verified
 *      provider confirmations — the Stripe webhook for a session already
 *      marked paid, and the Geidea callback after its signature, amount,
 *      currency, environment and order-inquiry checks — so a matching
 *      Order's mere existence IS the proof. An attempt row is never proof.
 *   2. DELIVERABLE SAFETY — new. `isDeliverableSafe` is the single reviewed
 *      authority: a non-null current fileKey, a SAFE verdict, and that verdict
 *      bound to THAT key. Nothing else delivers.
 *
 * Having paid is not a reason to receive malware. A buyer who purchased before
 * a file was replaced, or whose file later failed a scan, is refused here and
 * pointed at support — which is the correct outcome even though it is the
 * unhappy one.
 *
 * WHAT CHANGED, and why it mattered. This route used to hand back
 * `product.fileUrl`: redirected to it for email links, and serialised it into
 * JSON for the success page, which rendered it as an anchor. That URL is
 * permanent and unauthenticated — for legacy public objects it was an
 * infinitely shareable link to a paid asset, and for post-Stage-B private
 * objects it simply 403'd, so buyers of new products could not download at
 * all. `fileUrl` is no longer selected by this route, which is the cheapest
 * guarantee it cannot be delivered by accident.
 *
 * Delivery is now a short-lived signed URL minted from the DB-derived
 * `fileKey`, and only after both gates pass. The JSON channel returns an
 * application PATH rather than a URL, so the browser re-enters this handler
 * — and both gates — instead of holding a credential.
 */

/**
 * How long a buyer's delivery URL stays valid.
 *
 * Longer than inspection's 60s and deliberately so: a founder clicking
 * "inspect" is at a desk, while a buyer may be on a phone on mobile data
 * starting a 128MB download. The TTL only has to survive until the transfer
 * STARTS. Still bounded by the reviewed D1 ceiling, and asserted against it.
 */
const DOWNLOAD_TTL_SECONDS = MAX_DELIVERY_TTL_SECONDS;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ productId: string }> }
) {
  try {
    // Most channels here are bearer links rather than sign-ins — proof of
    // purchase is a (productId, credential) pair — so a guess is cheap. It now hands back
    // signed bytes rather than a URL that might 404, which is worth a limit.
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const { productId } = await params;
    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get("orderId");
    const ref = searchParams.get("ref");
    const token = searchParams.get("t");
    const purchase = searchParams.get("purchase");
    const format = searchParams.get("format");

    if (!productId) {
      return NextResponse.json(
        { error: "Product ID is required" },
        { status: 400 }
      );
    }

    // P0 AUTHORIZATION: a download requires proof of purchase, and proof of
    // purchase is an Order row. Orders are written only by signature-verified
    // provider confirmations, so a matching Order's mere existence IS proof
    // of a completed, paid purchase. No order => no file. The attempt table
    // that checkout writes is never consulted here: an attempt records an
    // intention, and nothing about it, not even a PAID status, is proof.
    //
    // Four channels, explicit and mutually exclusive. A request presenting
    // more than one credential is refused rather than resolved, so nothing
    // ever falls through from one channel into another.
    //
    //   geidea   bare productId + ?ref=<merchantReferenceId>  (success page)
    //   stripe   path is a Stripe session id `cs_…`, no query  (legacy success page)
    //   receipt  bare productId + ?t=<signed token>            (receipt email)
    //   account  bare productId + ?purchase=<Order id>         (My purchases, signed in)
    //
    // The first three are bearer links, so they EXPIRE: RECEIPT_LINK_TTL_DAYS
    // after the receipt was issued, or after the order for the success-page
    // links (lib/download-links). The account channel is a sign-in, not a
    // link: it works for as long as the buyer can sign in with the address
    // they bought with. The old receipt channel, `?orderId=`, was a bearer
    // that never expired; it is retired and always answers "expired".
    //
    // The safety gate is added AFTER this, never in place of it.
    let order: { id: string; productId: string } | null = null;
    let channel: "geidea" | "stripe" | "receipt" | "account" | null = null;
    let expired = false;

    const credentials = [ref, orderId, token, purchase].filter((value) => value !== null).length;
    if (credentials > 1) {
      // Two credentials at once is ambiguous by construction. Refused below.
    } else if (ref !== null) {
      // Geidea success-page channel. The reference is the buyer's bearer for
      // exactly one Order, and that Order must be a Geidea order for exactly
      // the requested product: a reference for product A never opens product
      // B. A malformed reference is refused without a query.
      channel = "geidea";
      if (isMerchantReference(ref) && !productId.startsWith("cs_")) {
        const found = await prisma.order.findUnique({
          where: { merchantReferenceId: ref },
          select: { id: true, productId: true, paymentProvider: true, createdAt: true },
        });
        if (
          found &&
          // A success-page reference exists for Geidea, PayPal and Stream orders alike.
          (found.paymentProvider === "GEIDEA" || found.paymentProvider === "PAYPAL" || found.paymentProvider === "STREAM") &&
          found.productId === productId
        ) {
          if (withinReceiptWindow(found.createdAt)) order = { id: found.id, productId: found.productId };
          else expired = true;
        }
      }
    } else if (productId.startsWith("cs_")) {
      // Stripe success-page channel: the path param is a Stripe checkout
      // session id. Kept for the dormant integration's historical orders.
      channel = "stripe";
      const found = await prisma.order.findUnique({
        where: { stripeSessionId: productId },
        select: { id: true, productId: true, createdAt: true },
      });
      if (found) {
        if (withinReceiptWindow(found.createdAt)) order = { id: found.id, productId: found.productId };
        else expired = true;
      }
    } else if (orderId !== null) {
      // The retired receipt channel. Answered without a query, so it tells a
      // guesser nothing about which orders exist.
      expired = true;
    } else if (token !== null) {
      // Receipt channel: a signed, dated link for one order and one product
      // (lib/download-links). The signature is checked before the expiry, and
      // the Order must still exist and still be for this product.
      channel = "receipt";
      const check = verifyReceiptToken(token, productId, env.NEXTAUTH_SECRET);
      if (check.ok) {
        const found = await prisma.order.findUnique({
          where: { id: check.orderId },
          select: { id: true, productId: true },
        });
        if (found && found.productId === productId) order = found;
      } else if (check.reason === "expired") {
        expired = true;
      }
    } else if (purchase !== null) {
      // Account channel: the signed-in buyer, by the address they bought
      // with. A session exists only for a verified address (authOptions), and
      // its email is the stored one, so this is proof the caller owns the
      // inbox the order was placed under. Compared case-insensitively, like
      // every other address in SaiFlow.
      channel = "account";
      const session = await getServerSession(authOptions);
      const email = session?.user?.email?.trim().toLowerCase();
      if (email) {
        const found = await prisma.order.findUnique({
          where: { id: purchase },
          select: { id: true, productId: true, customerEmail: true },
        });
        if (found && found.productId === productId && found.customerEmail.trim().toLowerCase() === email) {
          order = { id: found.id, productId: found.productId };
        }
      }
    }

    // An expired link from SaiFlow: not an error the buyer caused, so they
    // are sent to a page that explains how to download again. JSON callers
    // get a code instead of a redirect.
    if (expired) {
      if (format === "json") {
        return NextResponse.json({ error: "link_expired" }, { status: 410 });
      }
      const res = NextResponse.redirect(new URL("/download/expired", req.url), 303);
      res.headers.set("Cache-Control", "no-store");
      return res;
    }

    // No valid proof of purchase => refuse. Closes the unauthenticated
    // bare-productId enumeration hole.
    if (!order) {
      return NextResponse.json(
        { error: "Not authorized to download this product" },
        { status: 403 }
      );
    }

    const actualProductId = order.productId;
    const actualOrderId = order.id;

    // `fileUrl` is deliberately NOT selected. Nothing here needs it, and not
    // selecting it is the cheapest guarantee it can never be returned or
    // redirected to. The three scan columns are what the gate reads.
    const product = await prisma.product.findUnique({
      where: { id: actualProductId },
      select: {
        id: true,
        name: true,
        fileKey: true,
        fileScanStatus: true,
        fileScanKey: true,
        deliverables: {
          orderBy: { position: "asc" },
          select: { id: true, name: true, fileKey: true, fileScanStatus: true, fileScanKey: true },
        },
      },
    });

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    /**
     * THE SAFETY GATE. Called directly, never re-derived, never reduced to a
     * status check. It refuses a missing key, PENDING_SCAN, SCAN_ERROR,
     * UNSAFE, a SAFE verdict bound to a since-replaced key, and any status a
     * later migration might add.
     *
     * Legacy products land here too: rows predating Stage B carry no fileKey,
     * so they refuse rather than falling back to their old public URL. That
     * fallback is exactly what must not exist, and Stage E is what will give
     * these files a real verdict.
     *
     * The reason is not disclosed. A buyer learning that a file they bought
     * was flagged as malware tells them something about the seller that
     * SaiFlow should be deciding how to communicate, not leaking from an API.
     */
    if (!isDeliverableSafe(product)) {
      return NextResponse.json(
        {
          error: "file_not_available",
          message:
            "This file is not available for download. Please contact support.",
        },
        { status: 409 }
      );
    }

    // The relation is part of the select above. A missing list is not "no
    // extras": that would deliver the primary file and hide the rest.
    if (!Array.isArray(product.deliverables) || !extrasAreSafe(product.deliverables)) {
      return NextResponse.json(
        {
          error: "file_not_available",
          message:
            "This file is not available for download. Please contact support.",
        },
        { status: 409 }
      );
    }

    const extras = product.deliverables;
    const part = searchParams.get("part");
    if (extras.length > 0) {
      const basePath = `/api/download/${encodeURIComponent(productId)}`;
      const credential =
        channel === "geidea"
          ? `ref=${encodeURIComponent(ref ?? "")}`
          : channel === "stripe"
            ? ""
            : channel === "receipt"
              ? `t=${encodeURIComponent(token ?? "")}`
              : `purchase=${encodeURIComponent(actualOrderId)}`;
      const kitIndex = credential ? `${basePath}?${credential}` : basePath;
      const withPart = (id: string) => {
        const query = [credential, `part=${encodeURIComponent(id)}`].filter(Boolean).join("&");
        return `${basePath}?${query}`;
      };
      const kit = [
        { id: "primary", name: product.name },
        ...extras.map((row) => ({ id: row.id, name: row.name })),
      ];
      if (part !== null) {
        const chosen =
          part === "primary"
            ? { fileKey: product.fileKey as string }
            : extras.find((row) => row.id === part);
        if (!chosen || !("fileKey" in chosen) || !chosen.fileKey) {
          return NextResponse.json({ error: "Not authorized to download this product" }, { status: 404 });
        }
        const named = await serveNamedFile(chosen.fileKey);
        if (named) return named;
        const delivery = await createDeliveryUrl(chosen.fileKey, { ttlSeconds: DOWNLOAD_TTL_SECONDS });
        if (!delivery.ok) {
          return NextResponse.json({ error: "delivery_unavailable", reason: delivery.reason }, { status: 503 });
        }
        const res = NextResponse.redirect(delivery.url, 302);
        res.headers.set("Cache-Control", "no-store, must-revalidate");
        res.headers.set("Referrer-Policy", "no-referrer");
        return res;
      }
      if (format === "json") {
        return NextResponse.json({
          productName: product.name,
          downloadUrl: kitIndex,
          files: kit.map((file) => ({ name: file.name, downloadUrl: withPart(file.id) })),
        });
      }
      const items = kit
        .map(
          (file) =>
            `<li><a href="${escapeHtml(withPart(file.id))}">${escapeHtml(file.name)}</a></li>`
        )
        .join("");
      const html = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(product.name)}</title><h1>${escapeHtml(product.name)}</h1><ul>${items}</ul>`;
      return new NextResponse(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
      });
    }

    // Identifiers only — never the key, never a URL, and never a bearer in
    // full: the Order id opens the file on the receipt channel, so it is
    // logged redacted. The merchant reference is not logged at all.
    console.log(
      `Download authorized: product=${product.id} order=${redactId(actualOrderId)} channel=${channel}`
    );

    /**
     * JSON channel, for the success page.
     *
     * Returns an application PATH, never a URL to storage and never a signed
     * credential. The browser follows it back into this handler, so the
     * purchase and safety gates are re-evaluated at the moment of download
     * rather than trusted from whenever the page was rendered. It also means
     * nothing durable is embedded in the page.
     */
    if (format === "json") {
      return NextResponse.json({
        productName: product.name,
        // Rebuilt from validated inputs rather than echoing the request, so no
        // client-supplied query parameter can ride along.
        downloadUrl:
          channel === "geidea"
            ? `/api/download/${encodeURIComponent(productId)}?ref=${encodeURIComponent(ref ?? "")}`
            : channel === "stripe"
              ? `/api/download/${encodeURIComponent(productId)}`
              : channel === "receipt"
                ? `/api/download/${encodeURIComponent(productId)}?t=${encodeURIComponent(token ?? "")}`
                : `/api/download/${encodeURIComponent(productId)}?purchase=${encodeURIComponent(actualOrderId)}`,
      });
    }

    /**
     * Delivery. The key comes from the row — a client cannot supply one, and
     * `fileUrl` is not even loaded. Signing happens only here, after both
     * gates, so no refusal path can produce a credential.
     */
    const named = await serveNamedFile(product.fileKey as string);
    if (named) return named;
    const delivery = await createDeliveryUrl(product.fileKey as string, {
      ttlSeconds: DOWNLOAD_TTL_SECONDS,
    });

    if (!delivery.ok) {
      // Fail closed, surfacing only the failure category.
      return NextResponse.json(
        { error: "delivery_unavailable", reason: delivery.reason },
        { status: 503 }
      );
    }

    const res = NextResponse.redirect(delivery.url, 302);
    // `no-store` stops the redirect being cached and replayed after the
    // credential expires; `no-referrer` stops the URL travelling onward in a
    // Referer header. vercel.json already sets no-store across /api/*; this
    // repeats it so the guarantee does not depend on platform configuration.
    res.headers.set("Cache-Control", "no-store, must-revalidate");
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  } catch (error) {
    // Never echo the cause: it can carry a signed URL.
    console.error("Download error:", (error as Error)?.name);
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}

/**
 * Serve a stored .xlsx, .docx or .txt with its own type and filename.
 * Returns null for every other file so the signed-URL redirect stays.
 * A missing asset lookup (older test doubles) also returns null.
 */
async function serveNamedFile(key: string): Promise<NextResponse | null> {
  const lookup = (prisma as unknown as {
    fileAsset?: { findUnique: (args: { where: { key: string }; select: { name: true } }) => Promise<{ name: string } | null> };
  }).fileAsset?.findUnique;
  if (!lookup) return null;
  let storedName: string | null = null;
  try {
    const row = await lookup({ where: { key }, select: { name: true } });
    storedName = row?.name ?? null;
  } catch {
    return null;
  }
  const named =
    namedDownload(storedName, xlsxDownloadName, XLSX_DOWNLOAD_TYPE, xlsxContentDisposition) ??
    namedDownload(storedName, docxDownloadName, DOCX_DOWNLOAD_TYPE, docxContentDisposition) ??
    namedDownload(storedName, txtDownloadName, TXT_DOWNLOAD_TYPE, txtContentDisposition);
  if (!named) return null;
  // Loaded only for a named document so test doubles of the signed-URL helper
  // do not have to export the byte reader.
  const { readPrivateObject } = await import("@/lib/storage/provider");
  const read = await readPrivateObject(key);
  if (!read.ok) {
    return NextResponse.json({ error: "delivery_unavailable", reason: read.reason }, { status: 503 });
  }
  return new NextResponse(Buffer.from(read.bytes), {
    status: 200,
    headers: {
      "Content-Type": named.type,
      "Content-Disposition": named.disposition,
      "Cache-Control": "no-store, must-revalidate",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function namedDownload(
  storedName: string | null,
  nameOf: (name: string | null) => string | null,
  type: string,
  dispositionOf: (filename: string) => string
): { type: string; disposition: string } | null {
  const filename = nameOf(storedName);
  if (!filename) return null;
  return { type, disposition: dispositionOf(filename) };
}
