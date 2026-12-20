/**
 * Whether the hosted مجيب pass can be bought right now, read when /agents
 * renders. Same rule as the agent kits (lib/agents/kit-listings): the pass
 * product (slug HOSTED_PASS_PRODUCT_SLUG) in the founder shop (slug
 * KIT_LAUNCH_SHOP_SLUG AND id KIT_LAUNCH_SHOP_ID) and SELLABLE_PRODUCT_WHERE.
 *
 * Fails closed: env unset, no row, or a query error all mean null, and the
 * page keeps its current "Notify me". Only price and currency are read.
 */

import { prisma } from "@/lib/prisma";
import { SELLABLE_PRODUCT_WHERE } from "@/lib/sellable";
import { KIT_LAUNCH_SHOP_SLUG, founderShopId, type LiveKit } from "@/lib/agents/kit-products";
import { HOSTED_PASS_PRODUCT_SLUG, passProductPath } from "@/lib/hosted-agents/config";

/** Same shape as a live kit: a product page on this site and its price as text. */
export type LivePass = LiveKit;

export async function getLivePass(): Promise<LivePass | null> {
  const shopId = founderShopId();
  if (!shopId) return null;
  try {
    const row = await prisma.product.findFirst({
      where: {
        AND: [
          SELLABLE_PRODUCT_WHERE,
          { slug: HOSTED_PASS_PRODUCT_SLUG, shop: { id: shopId, slug: KIT_LAUNCH_SHOP_SLUG } },
        ],
      },
      select: { price: true, currency: true },
    });
    if (!row) return null;
    return {
      url: passProductPath(),
      price: row.price == null ? "" : String(row.price),
      currency: row.currency ?? "",
    };
  } catch (error) {
    console.warn("[hosted-agent] live pass skipped", (error as Error)?.name ?? "Error");
    return null;
  }
}
