/**
 * Live state for the agent pages, laid over the static catalog.
 *
 * The catalog (agents-data) keeps its statuses as they are. An agent is
 * shown as available, with a link to buy its kit, only when the server's
 * getLiveKits() (lib/agents/kit-listings) returned that agent. Anything
 * else, including an empty or missing map, renders exactly as before.
 */

import { AGENTS, type Agent } from "./agents-data";
import type { LiveKit, LiveKits } from "@/lib/agents/kit-products";

/** Status shown for a kit that can be bought now. */
export const LIVE_STATUS = { ar: "متاح الآن", en: "Available now" } as const;

/**
 * The agent's live kit, or undefined. Only an own entry with a link to a
 * product page on this site counts.
 */
export function liveKitFor(liveKits: LiveKits | undefined, agentId: string): LiveKit | undefined {
  if (!liveKits || !Object.prototype.hasOwnProperty.call(liveKits, agentId)) return undefined;
  const kit = liveKits[agentId];
  if (!kit || typeof kit.url !== "string" || !kit.url.startsWith("/shop/")) return undefined;
  return kit;
}

/** True when at least one of the eight agents has a live kit. */
export function hasLiveKit(liveKits: LiveKits | undefined): boolean {
  return AGENTS.some((agent) => liveKitFor(liveKits, agent.id) !== undefined);
}

export type AgentStatus = {
  ar: string;
  en: string;
  /** The kit can be bought now. */
  live: boolean;
  /** Show the coming-soon pill: the featured agent while it is not live. */
  soon: boolean;
};

/** What the status pill says for this agent, given its live kit if any. */
export function agentStatus(agent: Agent, kit: LiveKit | undefined): AgentStatus {
  if (kit) return { ar: LIVE_STATUS.ar, en: LIVE_STATUS.en, live: true, soon: false };
  return { ar: agent.statusAr, en: agent.statusEn, live: false, soon: agent.featured === true };
}

/** "{price} {currency}" from the product record, or null when there is no price. */
export function kitPriceLabel(kit: LiveKit): string | null {
  const amount = typeof kit.price === "string" ? kit.price.trim() : "";
  if (!amount) return null;
  const currency = typeof kit.currency === "string" ? kit.currency.trim() : "";
  return currency ? `${amount} ${currency}` : amount;
}
