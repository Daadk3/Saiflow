/**
 * Who may read which hosted-agent instance.
 *
 * Owner: the one instance whose ownerEmail equals the signed-in user's
 * email, trimmed and lower-cased. A session exists only for a verified
 * address (authOptions), the same proof /dashboard/purchases relies on.
 * There is no id in any owner request: the instance is always found from
 * the session, so one owner can never name another owner's row.
 *
 * Public: found by its unguessable publicSlug, and only ever turned into
 * PublicAgentView before it leaves the server. The owner's email, the
 * quota numbers and the raw setup never reach a visitor.
 */

import { prisma } from "@/lib/prisma";
import { HOSTED_AGENT_SLUG, isWellFormedPublicSlug, normalizeOwnerEmail } from "@/lib/hosted-agents/config";
import { isSetupComplete } from "@/lib/hosted-agents/prompt";
import type { ChatInstance } from "@/lib/hosted-agents/chat";

export const OWNER_INSTANCE_SELECT = {
  id: true,
  ownerEmail: true,
  messagesTotal: true,
  messagesUsed: true,
  publicSlug: true,
  publicEnabled: true,
  businessName: true,
  offer: true,
  details: true,
  tone: true,
  handoffContact: true,
} as const;

/** Fields the chat needs, without the owner's email. */
export const CHAT_INSTANCE_SELECT = {
  id: true,
  messagesTotal: true,
  messagesUsed: true,
  publicEnabled: true,
  businessName: true,
  offer: true,
  details: true,
  tone: true,
  handoffContact: true,
} as const;

export async function findOwnerInstance(sessionEmail: string | null | undefined) {
  const ownerEmail = normalizeOwnerEmail(sessionEmail);
  if (!ownerEmail) return null;
  return prisma.hostedAgentInstance.findUnique({
    where: { ownerEmail_agentSlug: { ownerEmail, agentSlug: HOSTED_AGENT_SLUG } },
    select: OWNER_INSTANCE_SELECT,
  });
}

export async function findPublicInstance(publicSlug: unknown): Promise<ChatInstance | null> {
  if (!isWellFormedPublicSlug(publicSlug)) return null;
  const row = await prisma.hostedAgentInstance.findUnique({
    where: { publicSlug },
    select: CHAT_INSTANCE_SELECT,
  });
  return row;
}

/** Everything a visitor of /a/<slug> may see. */
export type PublicAgentView = {
  state: "available" | "unavailable" | "contact_business";
  businessName: string;
  /** Shown only when the assistant cannot answer, and only if the owner set one. */
  handoffContact: string | null;
};

export function toPublicView(instance: ChatInstance | null): PublicAgentView {
  if (!instance || !instance.publicEnabled || !isSetupComplete(instance)) {
    return { state: "unavailable", businessName: "", handoffContact: null };
  }
  const exhausted = instance.messagesUsed >= instance.messagesTotal;
  return {
    state: exhausted ? "contact_business" : "available",
    businessName: instance.businessName,
    handoffContact: exhausted ? instance.handoffContact : null,
  };
}
