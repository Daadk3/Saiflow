/**
 * Who may see or manage one shop's discount codes.
 *
 * A code changes what a shop is paid, so it belongs to that shop alone:
 *   - a member of the shop (its owner or any other member) may list,
 *     create and turn off the shop's own codes;
 *   - a marketplace admin (ADMIN_EMAILS) may list any shop's codes, read
 *     only;
 *   - everyone else is refused.
 *
 * Membership is read from the database on every request, by the signed-in
 * session's email. Every query the routes then make is scoped to the
 * returned shopId, never to an id from the request alone.
 */

import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { isAdminEmail } from "@/lib/admin";
import { authOptions } from "@/app/api/auth/authOptions";

export type DiscountAccess =
  | { ok: true; shopId: string; canManage: boolean }
  | { ok: false; status: 401 | 403 | 404; error: string };

/** Pure: the decision, given who is asking and who the shop's members are. */
export function decideDiscountAccess(
  email: string | null | undefined,
  shop: { id: string; shopUsers: ReadonlyArray<{ user: { email: string } }> } | null,
  isAdmin: boolean,
  need: "view" | "manage"
): DiscountAccess {
  if (!email) return { ok: false, status: 401, error: "Unauthorized" };
  if (!shop) return { ok: false, status: 404, error: "Shop not found" };
  const member = shop.shopUsers.some((m) => m.user.email.toLowerCase() === email.toLowerCase());
  if (member) return { ok: true, shopId: shop.id, canManage: true };
  if (isAdmin && need === "view") return { ok: true, shopId: shop.id, canManage: false };
  return { ok: false, status: 403, error: "Access denied" };
}

export async function discountAccess(slug: string, need: "view" | "manage"): Promise<DiscountAccess> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ?? null;
  if (!email) return decideDiscountAccess(null, null, false, need);
  const shop = await prisma.shop.findUnique({
    where: { slug },
    select: { id: true, shopUsers: { select: { user: { select: { email: true } } } } },
  });
  return decideDiscountAccess(email, shop, isAdminEmail(email), need);
}
