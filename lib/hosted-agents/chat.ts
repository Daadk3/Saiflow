/**
 * One chat turn for a hosted agent, shared by the owner's test chat and the
 * public chat. The routes check who may ask and rate-limit; this decides
 * whether the AI is called at all, and pays for it from the quota.
 *
 * Order of checks, and the AI is called only past all of them:
 *   1. setup filled in (otherwise "unavailable");
 *   2. public chat only: the link is enabled (otherwise "unavailable");
 *   3. messages left (otherwise a "contact the business" reply);
 *   4. one message reserved atomically in the database (lib/hosted-agents/quota).
 * A failed or timed-out AI call gives its message back; it still counts
 * toward the day's ceiling unless the provider refused it outright.
 *
 * The model sees the server-built system prompt, then at most the last
 * CHAT_LIMITS.historyTurns earlier turns (each cut to historyChars, roles
 * user/assistant only), then the new message. Anything else the browser
 * sends, a "system" role included, is dropped.
 */

import type { HostedAgentChannel } from "@prisma/client";
import { ProviderCallError, ProviderTimeoutError, generateChatText, type ChatMessage } from "@/lib/ai/provider";
import { CHAT_LIMITS, type HostedTone } from "@/lib/hosted-agents/config";
import { buildSystemPrompt, isSetupComplete } from "@/lib/hosted-agents/prompt";
import { refundMessage, reserveMessage } from "@/lib/hosted-agents/quota";
import { recordExchange } from "@/lib/hosted-agents/messages";

/** The instance fields a chat turn reads. Never sent to a browser as is. */
export type ChatInstance = {
  id: string;
  businessName: string;
  offer: string;
  details: string;
  tone: HostedTone;
  handoffContact: string | null;
  publicEnabled: boolean;
  messagesUsed: number;
  messagesTotal: number;
};

export type ChatOutcome =
  | { kind: "reply"; text: string }
  | { kind: "unavailable" }
  | { kind: "contact_business"; text: string; reason: "exhausted" | "daily_ceiling" }
  | { kind: "failed" };

/** Earlier turns from the browser, cleaned: only user/assistant, trimmed, cut, last N. */
export function sanitizeHistory(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatMessage[] = [];
  for (const item of raw.slice(-50)) {
    if (!item || typeof item !== "object") continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") continue;
    if (typeof content !== "string") continue;
    const text = content.trim().slice(0, CHAT_LIMITS.historyChars);
    if (text) turns.push({ role, content: text });
  }
  return turns.slice(-CHAT_LIMITS.historyTurns);
}

/**
 * Friendly Arabic + English note sent instead of an AI reply when no message
 * can be spent. Uses the owner's handoff contact when set. Says nothing
 * about quotas or the owner's account.
 */
export function contactBusinessText(instance: Pick<ChatInstance, "businessName" | "handoffContact">): string {
  const name = instance.businessName.trim();
  const contact = instance.handoffContact?.trim();
  const ar = contact
    ? `عذرا، المساعد الذكي غير متاح الآن. تقدر تتواصل مع ${name || "النشاط"} مباشرة عبر: ${contact}`
    : `عذرا، المساعد الذكي غير متاح الآن. فضلا تواصل مع ${name || "النشاط"} مباشرة.`;
  const en = contact
    ? `Sorry, the AI assistant is not available right now. Please contact ${name || "the business"} directly: ${contact}`
    : `Sorry, the AI assistant is not available right now. Please contact ${name || "the business"} directly.`;
  return `${ar}\n\n${en}`;
}

/**
 * True only when the provider turned the request away before generating
 * anything (an HTTP error status, or no key), so nothing was billed. A
 * timeout, or an empty, truncated or refused answer, may have been billed.
 */
export function providerRefusedRequest(error: unknown): boolean {
  if (!(error instanceof ProviderCallError)) return false;
  return /^http_\d{3}$/.test(error.message) || error.message === "missing_key";
}

export async function runChatTurn(input: {
  instance: ChatInstance;
  channel: HostedAgentChannel;
  message: string;
  history: ChatMessage[];
  conversationId: string;
}): Promise<ChatOutcome> {
  const { instance, channel } = input;
  if (!isSetupComplete(instance)) return { kind: "unavailable" };
  if (channel === "PUBLIC" && !instance.publicEnabled) return { kind: "unavailable" };
  if (instance.messagesUsed >= instance.messagesTotal) {
    return { kind: "contact_business", text: contactBusinessText(instance), reason: "exhausted" };
  }

  const reserved = await reserveMessage(instance.id, { requirePublic: channel === "PUBLIC" });
  if (!reserved.ok) {
    if (reserved.reason === "unavailable") return { kind: "unavailable" };
    return { kind: "contact_business", text: contactBusinessText(instance), reason: reserved.reason };
  }

  let text: string;
  try {
    const result = await generateChatText({
      system: buildSystemPrompt(instance),
      messages: [...input.history, { role: "user", content: input.message }],
      maxOutputTokens: CHAT_LIMITS.maxOutputTokens,
    });
    text = result.text.trim();
    if (!text) throw new Error("empty");
  } catch (error) {
    await refundMessage(reserved.reservation, { releaseDaily: providerRefusedRequest(error) });
    // A provider error's code (http_429, timeout, ...) or the error's name:
    // never the conversation or the provider's response body.
    const code =
      error instanceof ProviderCallError || error instanceof ProviderTimeoutError
        ? error.message
        : (error as Error)?.name ?? "Error";
    console.warn("[hosted-agent] reply failed", code);
    return { kind: "failed" };
  }

  await recordExchange({
    instanceId: instance.id,
    channel,
    conversationId: input.conversationId,
    userText: input.message,
    assistantText: text,
  });
  return { kind: "reply", text };
}
