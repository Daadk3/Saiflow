import { NextResponse } from "next/server";
import { findOwnerInstance } from "@/lib/hosted-agents/access";
import { runChatTurn, sanitizeHistory } from "@/lib/hosted-agents/chat";
import { FAILED_TEXT, INVALID_TEXT, RATE_LIMITED_TEXT, UNAVAILABLE_TEXT } from "@/lib/hosted-agents/copy";
import { ownerGate } from "@/lib/hosted-agents/owner-request";
import { chatBodySchema, isJsonRequest, readJson } from "@/lib/hosted-agents/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The owner's test chat in /dashboard/agents. Same agent, same prompt, same
 * quota as the public chat: every reply spends one message. Works while the
 * public link is paused, so the owner can try a setup before sharing it.
 */
export async function POST(req: Request) {
  const gate = await ownerGate();
  if (!gate.ok) {
    return NextResponse.json(
      { state: gate.error, text: gate.error === "rate_limited" ? RATE_LIMITED_TEXT : UNAVAILABLE_TEXT },
      { status: gate.status },
    );
  }
  if (!isJsonRequest(req)) return NextResponse.json({ state: "invalid", text: INVALID_TEXT }, { status: 415 });
  const parsed = chatBodySchema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ state: "invalid", text: INVALID_TEXT }, { status: 400 });

  try {
    const instance = await findOwnerInstance(gate.email);
    if (!instance) return NextResponse.json({ state: "unavailable", text: UNAVAILABLE_TEXT }, { status: 404 });

    const outcome = await runChatTurn({
      instance,
      channel: "TEST",
      message: parsed.data.message,
      history: sanitizeHistory(parsed.data.history),
      conversationId: parsed.data.conversationId,
    });
    const fresh = await findOwnerInstance(gate.email);
    const usage = fresh ? { messagesUsed: fresh.messagesUsed, messagesTotal: fresh.messagesTotal } : {};
    switch (outcome.kind) {
      case "reply":
        return NextResponse.json({ state: "reply", text: outcome.text, ...usage });
      case "contact_business":
        return NextResponse.json({ state: "contact_business", reason: outcome.reason, text: outcome.text, ...usage });
      case "unavailable":
        return NextResponse.json({ state: "setup_needed", text: UNAVAILABLE_TEXT, ...usage }, { status: 409 });
      case "failed":
        return NextResponse.json({ state: "failed", text: FAILED_TEXT, ...usage }, { status: 502 });
    }
  } catch (error) {
    console.error("[hosted-agent] test chat failed", (error as Error)?.name ?? "Error");
    return NextResponse.json({ state: "failed", text: FAILED_TEXT }, { status: 503 });
  }
}
