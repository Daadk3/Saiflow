import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "../../../../../auth/authOptions";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { NO_STORE_HEADERS, paymentDocumentsOwnerAccess } from "@/lib/payment-documents";
import { openPaymentDocument } from "@/lib/payment-documents-delivery";

/**
 * Open one of the store's own payment documents: the OWNER only.
 *
 * Redirects to a signed link that expires in a minute. The file is looked up
 * inside the owner's store only, so another store's file id is a 404. Each
 * open is written to PaymentDocumentAccessLog.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; fileId: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: NO_STORE_HEADERS });
    }
    const { slug, fileId } = await params;
    const session = await getServerSession(authOptions);
    const email = session?.user?.email ?? null;
    const access = await paymentDocumentsOwnerAccess(slug, email);
    if (!access.ok) {
      return NextResponse.json({ error: "Not available" }, { status: access.status, headers: NO_STORE_HEADERS });
    }

    const opened = await openPaymentDocument({
      fileId,
      shopId: access.shopId,
      actorRole: "OWNER",
      actorEmail: email as string,
    });
    if (!opened.ok) {
      return NextResponse.json({ error: "Not available" }, { status: opened.status, headers: NO_STORE_HEADERS });
    }
    const res = NextResponse.redirect(opened.url, 302);
    for (const [name, value] of Object.entries(NO_STORE_HEADERS)) res.headers.set(name, value);
    return res;
  } catch (error) {
    console.error("Error opening a payment document:", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
