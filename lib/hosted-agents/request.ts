/**
 * Request parsing shared by the hosted-agent routes.
 */

import { z } from "zod";
import { CHAT_LIMITS, isWellFormedConversationId } from "@/lib/hosted-agents/config";

/**
 * JSON bodies only. A cross-site HTML form cannot send application/json
 * without a CORS preflight this site never answers, so requiring it keeps a
 * signed-in owner's cookie from being used by another site's form.
 */
export function isJsonRequest(req: Request): boolean {
  return (req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

export const chatBodySchema = z.object({
  message: z.string().trim().min(1).max(CHAT_LIMITS.messageChars),
  // Cleaned by sanitizeHistory; anything malformed is dropped, not refused.
  history: z.unknown().optional(),
  conversationId: z.string().refine(isWellFormedConversationId),
});
