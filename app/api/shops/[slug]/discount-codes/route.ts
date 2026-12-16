/**
 * One shop's discount codes: list them, create one.
 *
 * Access is decided by lib/discounts/access on every request: the shop's
 * members manage, a marketplace admin may read, nobody else gets anything.
 * Every query below is scoped to the shop that decision returned, so one
 * shop's codes, and one shop's products, never reach another.
 *
 * Creating a code moves no money and changes no order or price. It only
 * lets checkout charge less for this shop's own products from now on.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { discountAccess } from "@/lib/discounts/access";
import { parseNewCode } from "@/lib/discounts/input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Plenty for a shop; keeps the table and the list bounded. */
const MAX_CODES_PER_SHOP = 200;

const CODE_SELECT = {
  id: true,
  code: true,
  percentOff: true,
  productId: true,
  maxUses: true,
  usedCount: true,
  expiresAt: true,
  active: true,
  createdAt: true,
  product: { select: { name: true } },
} as const;

type CodeRecord = {
  id: string;
  code: string;
  percentOff: number;
  productId: string | null;
  maxUses: number | null;
  usedCount: number;
  expiresAt: Date | null;
  active: boolean;
  createdAt: Date;
  product: { name: string } | null;
};

function view(row: CodeRecord) {
  return {
    id: row.id,
    code: row.code,
    percentOff: row.percentOff,
    productId: row.productId,
    productName: row.product?.name ?? null,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    const { slug } = await params;
    const access = await discountAccess(slug, "view");
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    const [codes, products] = await Promise.all([
      prisma.discountCode.findMany({
        where: { shopId: access.shopId },
        orderBy: { createdAt: "desc" },
        take: MAX_CODES_PER_SHOP,
        select: CODE_SELECT,
      }),
      prisma.product.findMany({
        where: { shopId: access.shopId },
        orderBy: { name: "asc" },
        take: 500,
        select: { id: true, name: true },
      }),
    ]);
    return NextResponse.json({ canManage: access.canManage, codes: codes.map(view), products });
  } catch (error) {
    console.error("Error loading discount codes:", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    const { slug } = await params;
    const access = await discountAccess(slug, "manage");
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    }

    const input = parseNewCode(body);
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const { code, percentOff, productId, maxUses, expiresAt } = input.value;

    // A product-specific code may only name one of THIS shop's products.
    if (productId !== null) {
      const product = await prisma.product.findFirst({
        where: { id: productId, shopId: access.shopId },
        select: { id: true },
      });
      if (!product) return NextResponse.json({ error: "invalid_product" }, { status: 400 });
    }

    const existing = await prisma.discountCode.count({ where: { shopId: access.shopId } });
    if (existing >= MAX_CODES_PER_SHOP) return NextResponse.json({ error: "too_many_codes" }, { status: 400 });

    try {
      const created = await prisma.discountCode.create({
        data: { shopId: access.shopId, code, percentOff, productId, maxUses, expiresAt },
        select: CODE_SELECT,
      });
      return NextResponse.json({ code: view(created) }, { status: 201 });
    } catch (error) {
      // The unique (shopId, code): this shop already has that code.
      if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002") {
        return NextResponse.json({ error: "code_exists" }, { status: 409 });
      }
      throw error;
    }
  } catch (error) {
    console.error("Error creating discount code:", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
