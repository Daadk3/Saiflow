/**
 * The signed-in owner for a hosted-agent API request.
 *
 * The instance is always found from the session's email, never from an id
 * in the request, so an owner can only ever reach their own row.
 */

import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/authOptions";
import { accountKey, rateLimiters } from "@/lib/rate-limit";
import { normalizeOwnerEmail } from "@/lib/hosted-agents/config";

export type OwnerGate =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 429; error: "unauthorized" | "rate_limited" };

export async function ownerGate(): Promise<OwnerGate> {
  const session = await getServerSession(authOptions);
  const email = session?.user ? normalizeOwnerEmail(session.user.email) : "";
  if (!email) return { ok: false, status: 401, error: "unauthorized" };
  if (!rateLimiters.hostedAgentOwner(accountKey(email)).success) {
    return { ok: false, status: 429, error: "rate_limited" };
  }
  return { ok: true, email };
}
