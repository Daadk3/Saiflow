/**
 * Copy for the hosted مجيب pass on /agents, shown only for Customer Service
 * and only while getLivePass() (lib/hosted-agents/pass-listing) returned the
 * pass product. Describes what exists: an agent hosted on SaiFlow that
 * answers from the business details its owner enters. No price, number or
 * date is written here; the amount comes from the product record.
 */

import { HOSTED_AGENT_SLUG } from "@/lib/hosted-agents/config";
import type { LivePass } from "@/lib/hosted-agents/pass-listing";

export const HOSTED_PASS_COPY = {
  descAr: "يرد على عملائك من معلومات نشاطك التي تكتبها، عبر رابط محادثة تشاركه أو تضعه في موقعك، ويحيل الحالات الصعبة إليك.",
  descEn: "Answers your customers from the business details you enter, through a chat link you share or embed, and hands tough cases to you.",
  badgeAr: "يعمل على SaiFlow",
  badgeEn: "Hosted on SaiFlow",
  heroAr: "جديد: مجيب يعمل على SaiFlow مباشرة ويرد على عملائك من معلومات نشاطك.",
  heroEn: "New: Mujeeb runs on SaiFlow and answers your customers from your business details.",
} as const;

/** The live pass for this agent, or null. Only Customer Service has one. */
export function passFor(livePass: LivePass | null | undefined, agentId: string): LivePass | null {
  if (agentId !== HOSTED_AGENT_SLUG || !livePass) return null;
  if (typeof livePass.url !== "string" || !livePass.url.startsWith("/shop/")) return null;
  return livePass;
}
