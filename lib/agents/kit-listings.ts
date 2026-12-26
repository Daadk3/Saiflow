/**
 * Which agent kits can be bought right now, read from the database when
 * /agents renders. The static catalog (components/agents/agents-data) never
 * changes; this map is laid on top of it.
 *
 * A kit is live only when its product:
 * - has one of the eight kit slugs (KIT_PRODUCT_SLUGS),
 * - sits in the founder's shop: slug KIT_LAUNCH_SHOP_SLUG AND id equal to
 *   the KIT_LAUNCH_SHOP_ID env var, and
 * - passes SELLABLE_PRODUCT_WHERE: active, approved, shop active, the shop's
 *   sales switch on, and a file that passed the safety check.
 *
 * It fails closed: with KIT_LAUNCH_SHOP_ID unset or blank, or if the query
 * throws, the map is empty and every agent stays as the catalog shows it.
 * Only slug, price and currency are read; file keys never leave the server.
 */

import { prisma } from "@/lib/prisma";
import { SELLABLE_PRODUCT_WHERE } from "@/lib/sellable";
import {
  KIT_LAUNCH_SHOP_SLUG,
  KIT_PRODUCT_SLUGS,
  agentIdForKitSlug,
  founderShopId,
  type LiveKits,
} from "@/lib/agents/kit-products";

/** The kit's public product page, on the same site the visitor is on. */
export function kitProductPath(productSlug: string): string {
  return `/shop/${encodeURIComponent(KIT_LAUNCH_SHOP_SLUG)}/product/${encodeURIComponent(productSlug)}`;
}

export async function getLiveKits(): Promise<LiveKits> {
  const shopId = founderShopId();
  if (!shopId) return {};
  try {
    const rows = await prisma.product.findMany({
      where: {
        AND: [
          SELLABLE_PRODUCT_WHERE,
          {
            slug: { in: Object.values(KIT_PRODUCT_SLUGS) },
            shop: { id: shopId, slug: KIT_LAUNCH_SHOP_SLUG },
          },
        ],
      },
      select: { slug: true, price: true, currency: true },
    });
    const live: LiveKits = {};
    for (const row of rows) {
      const agentId = agentIdForKitSlug(row.slug);
      if (!agentId) continue;
      live[agentId] = {
        url: kitProductPath(row.slug),
        price: row.price == null ? "" : String(row.price),
        currency: row.currency ?? "",
      };
    }
    return live;
  } catch (error) {
    console.warn("[agent-kit] live kits skipped", (error as Error)?.name ?? "Error");
    return {};
  }
}
