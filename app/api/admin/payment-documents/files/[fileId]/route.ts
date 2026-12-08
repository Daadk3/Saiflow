import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "../../../../auth/authOptions";
import { isAdminEmail } from "@/lib/admin";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { NO_STORE_HEADERS } from "@/lib/payment-documents";
import { openPaymentDocument } from "@/lib/payment-documents-delivery";

/**
 * The founder admin opens a store's payment document.
 *
 * Admin-only (ADMIN_EMAILS), checked here and not only by the page layout.
 * Redirects to a signed link that expires in a minute; each open is written
 * to PaymentDocumentAccessLog. Files are never emailed.
 */
export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: NO_STORE_HEADERS });
    }
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE_HEADERS });
    if (!isAdminEmail(email)) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: NO_STORE_HEADERS });

    const { fileId } = await params;
    const opened = await openPaymentDocument({ fileId, actorRole: "ADMIN", actorEmail: email });
    if (!opened.ok) {
      return NextResponse.json({ error: "Not available" }, { status: opened.status, headers: NO_STORE_HEADERS });
    }
    const res = NextResponse.redirect(opened.url, 302);
    for (const [name, value] of Object.entries(NO_STORE_HEADERS)) res.headers.set(name, value);
    return res;
  } catch (error) {
    console.error("Error opening a payment document (admin):", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
