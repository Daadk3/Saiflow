/**
 * The eight kit product slugs (lib/agents/kit-products), in one place.
 *
 * - The map is exactly the eight agent ids -> agent-kit-<id>.
 * - Each slug is what the product form makes from the English title Dodo
 *   types ("Agent Kit <name> | حزمة <Arabic name>"): slugBase drops the
 *   Arabic part, so the listing steps and the code cannot drift apart.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "@/components/agents/agents-data";
import { KIT_LAUNCH_SHOP_SLUG, KIT_PRODUCT_SLUGS, agentIdForKitSlug } from "@/lib/agents/kit-products";
import { slugBase } from "@/lib/slug";

const EIGHT: Record<string, string> = {
  "customer-service": "agent-kit-customer-service",
  "content-writer": "agent-kit-content-writer",
  sales: "agent-kit-sales",
  bookkeeping: "agent-kit-bookkeeping",
  "social-media": "agent-kit-social-media",
  appointments: "agent-kit-appointments",
  research: "agent-kit-research",
  "personal-assistant": "agent-kit-personal-assistant",
};

/** The English part of each product name, exactly as the listing steps give it. */
const TITLES: Record<string, string> = {
  "customer-service": "Agent Kit Customer Service",
  "content-writer": "Agent Kit Content Writer",
  sales: "Agent Kit Sales",
  bookkeeping: "Agent Kit Bookkeeping",
  "social-media": "Agent Kit Social Media",
  appointments: "Agent Kit Appointments",
  research: "Agent Kit Research",
  "personal-assistant": "Agent Kit Personal Assistant",
};

describe("the kit product slugs", () => {
  test("the map equals the eight slugs exactly, all in Sahab Store", () => {
    assert.deepEqual({ ...KIT_PRODUCT_SLUGS }, EIGHT);
    assert.deepEqual(Object.keys(KIT_PRODUCT_SLUGS), AGENTS.map((agent) => agent.id));
    assert.equal(KIT_LAUNCH_SHOP_SLUG, "sahab-store");
    assert.ok(Object.isFrozen(KIT_PRODUCT_SLUGS));
  });

  test("every slug maps back to its agent, and nothing else does", () => {
    for (const [agentId, slug] of Object.entries(EIGHT)) assert.equal(agentIdForKitSlug(slug), agentId);
    for (const other of ["agent-kit-unknown", "agent-kit-", "customer-service", "", null, undefined, "toString", "__proto__"]) {
      assert.equal(agentIdForKitSlug(other), undefined, String(other));
    }
  });

  for (const agent of AGENTS) {
    test(`"${TITLES[agent.id]}" slugifies to ${EIGHT[agent.id]}`, () => {
      assert.equal(slugBase(TITLES[agent.id]), KIT_PRODUCT_SLUGS[agent.id]);
      // The full product name keeps the same slug: the Arabic letters drop out.
      assert.equal(slugBase(`${TITLES[agent.id]} | حزمة ${agent.nameAr}`), KIT_PRODUCT_SLUGS[agent.id]);
    });
  }
});
