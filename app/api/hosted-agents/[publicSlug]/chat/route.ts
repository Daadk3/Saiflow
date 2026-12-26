import { NextResponse } from "next/server";
import { getClientIp, rateLimiters, retryAfterSeconds } from "@/lib/rate-limit";
import { findPublicInstance } from "@/lib/hosted-agents/access";
import { runChatTurn, sanitizeHistory } from "@/lib/hosted-agents/chat";
import { FAILED_TEXT, INVALID_TEXT, RATE_LIMITED_TEXT, UNAVAILABLE_TEXT } from "@/lib/hosted-agents/copy";
import { chatBodySchema, isJsonRequest, readJson } from "@/lib/hosted-agents/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The public chat for /a/<publicSlug>. No login.
 *
 * Answers only { state, text }. An unknown slug, a paused link and an
 * unfinished setup all get the same "unavailable" answer, so the route
 * cannot be used to learn which links exist. The owner's email, the quota
 * numbers and the setup never leave the server.
 *
 * Rate limits (in memory, per serverless instance): 20 per 10 minutes per
 * address and 60 per 10 minutes per agent. The spend control is the quota
 * and the daily ceiling in the database (lib/hosted-agents/quota).
 */
export async function POST(req: Request, { params }: { params: Promise<{ publicSlug: string }> }) {
  const ipLimit = rateLimiters.hostedAgentIp(getClientIp(req));
  if (!ipLimit.success) {
    return NextResponse.json(
      { state: "rate_limited", text: RATE_LIMITED_TEXT },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds(ipLimit.resetTime)) } },
    );
  }

  if (!isJsonRequest(req)) return NextResponse.json({ state: "invalid", text: INVALID_TEXT }, { status: 415 });
  const parsed = chatBodySchema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ state: "invalid", text: INVALID_TEXT }, { status: 400 });

  const { publicSlug } = await params;
  let instance;
  try {
    instance = await findPublicInstance(publicSlug);
  } catch (error) {
    console.error("[hosted-agent] public lookup failed", (error as Error)?.name ?? "Error");
    return NextResponse.json({ state: "failed", text: FAILED_TEXT }, { status: 503 });
  }
  if (!instance) return NextResponse.json({ state: "unavailable", text: UNAVAILABLE_TEXT }, { status: 404 });

  const instanceLimit = rateLimiters.hostedAgentInstance(instance.id);
  if (!instanceLimit.success) {
    return NextResponse.json(
      { state: "rate_limited", text: RATE_LIMITED_TEXT },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds(instanceLimit.resetTime)) } },
    );
  }

  try {
    const outcome = await runChatTurn({
      instance,
      channel: "PUBLIC",
      message: parsed.data.message,
      history: sanitizeHistory(parsed.data.history),
      conversationId: parsed.data.conversationId,
    });
    switch (outcome.kind) {
      case "reply":
        return NextResponse.json({ state: "reply", text: outcome.text });
      case "contact_business":
        return NextResponse.json({ state: "contact_business", text: outcome.text });
      case "unavailable":
        return NextResponse.json({ state: "unavailable", text: UNAVAILABLE_TEXT }, { status: 404 });
      case "failed":
        return NextResponse.json({ state: "failed", text: FAILED_TEXT }, { status: 502 });
    }
  } catch (error) {
    console.error("[hosted-agent] public chat failed", (error as Error)?.name ?? "Error");
    return NextResponse.json({ state: "failed", text: FAILED_TEXT }, { status: 503 });
  }
}
