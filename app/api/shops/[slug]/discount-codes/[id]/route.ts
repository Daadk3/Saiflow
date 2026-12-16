/**
 * Turn one of a shop's discount codes off, or back on.
 *
 * Only `active` can change. A code's percentage, product, limit and expiry
 * are fixed once created, so what a buyer was shown cannot shift under
 * them; to change terms a seller turns the code off and makes a new one.
 * Codes are never deleted, because orders refer to them.
 *
 * The update matches on the code's id AND the shop the access check
 * returned, in one statement, so a member of one shop cannot touch another
 * shop's code by guessing its id.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { discountAccess } from "@/lib/discounts/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    const { slug, id } = await params;
    const access = await discountAccess(slug, "manage");
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    let active: unknown;
    try {
      const parsed: unknown = await req.json();
      active = typeof parsed === "object" && parsed !== null ? (parsed as { active?: unknown }).active : undefined;
    } catch {
      return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    }
    if (typeof active !== "boolean") return NextResponse.json({ error: "invalid_body" }, { status: 400 });

    const updated = await prisma.discountCode.updateMany({
      where: { id, shopId: access.shopId },
      data: { active },
    });
    if (updated.count !== 1) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ id, active });
  } catch (error) {
    console.error("Error updating discount code:", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
