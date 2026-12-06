import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isDeliverableSafe } from "@/lib/file-safety";
import { getClientIp, rateLimiters } from "@/lib/rate-limit";
import {
  CUSTOMER_SERVICE_AGENT_SLUG,
  CUSTOMER_SERVICE_KIT_PRODUCT_SLUG,
  verifyKitDownloadToken,
} from "@/lib/agents/kit-launch";

const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * The Customer Service kit file, for one notify-list address.
 *
 * Closed unless every one of these is true: the token is a real launch link
 * still in date, that address is still on the customer-service list, and a
 * product with slug agent-kit-customer-service is approved with a file that
 * passed the safety check. Anything else is a 404, with no hint which check
 * failed. This route does not send mail and does not create that product.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!rateLimiters.api(getClientIp(req)).success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { slug } = await params;
  if (slug !== CUSTOMER_SERVICE_AGENT_SLUG) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const token = new URL(req.url).searchParams.get("t") ?? "";
  const checked = verifyKitDownloadToken(token, process.env.NEXTAUTH_SECRET);
  if (!checked.ok) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  try {
    const [onList, product] = await Promise.all([
      prisma.agentWaitlist.findFirst({
        where: { email: checked.email, agentSlug: CUSTOMER_SERVICE_AGENT_SLUG },
        select: { id: true },
      }),
      prisma.product.findFirst({
        where: { slug: CUSTOMER_SERVICE_KIT_PRODUCT_SLUG, moderationStatus: "APPROVED" },
        select: { fileKey: true, fileScanStatus: true, fileScanKey: true },
      }),
    ]);
    if (!onList || !product || !isDeliverableSafe(product)) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    const filePath = path.join(process.cwd(), "kits", CUSTOMER_SERVICE_AGENT_SLUG, "kit.docx");
    const bytes = new Uint8Array(await readFile(filePath));
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": DOCX,
        "Content-Disposition": 'attachment; filename="saiflow-customer-service-kit.docx"',
        "Cache-Control": "no-store, must-revalidate",
      },
    });
  } catch (error) {
    console.warn("[agent-kit] download refused", (error as Error)?.name ?? "Error");
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}
