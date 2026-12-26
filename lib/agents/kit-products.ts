/**
 * The eight agent kits as products: which product slug, in which shop,
 * belongs to which agent. One place, shared by the launch mail
 * (lib/agents/kit-launch) and the live state on /agents
 * (lib/agents/kit-listings).
 *
 * Each kit is its own product in the founder's shop (Sahab Store). Its slug
 * is `agent-kit-<agent id>`, which is what the product form makes from the
 * English title "Agent Kit <name>" (tests/agent-kit-products.test.ts holds
 * the two in agreement). The price lives on the product record only; no
 * price, discount or date is written here.
 *
 * No database access in this file, so client components can import its
 * types and the map.
 */

import { AGENTS } from "@/components/agents/agents-data";
import { NEUTRAL_SHOP_SLUG } from "@/lib/shop-slug";

/**
 * The founder's own shop (Sahab Store). The only shop whose products can
 * trigger a launch mail or show as available on /agents. Its old slug,
 * daad-s-store, is not accepted: once the row moved, that name is free for
 * another shop to take.
 */
export const KIT_LAUNCH_SHOP_SLUG = NEUTRAL_SHOP_SLUG;

/**
 * Env var holding the founder shop's id (Shop.id). Required on top of the
 * slug check. Unset or blank means no launch mail and no kit shown as live.
 */
export const KIT_LAUNCH_SHOP_ID_ENV = "KIT_LAUNCH_SHOP_ID";

/** Agent id -> product slug, inside KIT_LAUNCH_SHOP_SLUG. */
export const KIT_PRODUCT_SLUGS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(AGENTS.map((agent) => [agent.id, `agent-kit-${agent.id}`])),
);

/** The agent a kit product slug belongs to, or undefined for any other slug. */
export function agentIdForKitSlug(slug: string | null | undefined): string | undefined {
  if (!slug) return undefined;
  for (const [agentId, kitSlug] of Object.entries(KIT_PRODUCT_SLUGS)) {
    if (kitSlug === slug) return agentId;
  }
  return undefined;
}

/** The founder shop id from the env, trimmed; null when unset or blank. */
export function founderShopId(): string | null {
  const value = process.env[KIT_LAUNCH_SHOP_ID_ENV]?.trim();
  return value ? value : null;
}

/**
 * A kit that can be bought now. `price` and `currency` are copied from the
 * product record as text, so the page never writes a number of its own.
 */
export type LiveKit = { url: string; price: string; currency: string };

/** Agent id -> its live kit. An agent missing from the map is not live. */
export type LiveKits = Record<string, LiveKit>;
