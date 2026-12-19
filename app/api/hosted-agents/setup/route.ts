import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HOSTED_AGENT_SLUG } from "@/lib/hosted-agents/config";
import { ownerGate } from "@/lib/hosted-agents/owner-request";
import { isJsonRequest, readJson } from "@/lib/hosted-agents/request";
import { setupSchema } from "@/lib/hosted-agents/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saves the owner's business details. Only the signed-in owner's own row. */
export async function PUT(req: Request) {
  const gate = await ownerGate();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  if (!isJsonRequest(req)) return NextResponse.json({ error: "invalid" }, { status: 415 });

  const parsed = setupSchema.safeParse(await readJson(req));
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "")))].filter(Boolean);
    return NextResponse.json({ error: "invalid", fields }, { status: 400 });
  }

  try {
    const result = await prisma.hostedAgentInstance.updateMany({
      where: { ownerEmail: gate.email, agentSlug: HOSTED_AGENT_SLUG },
      data: parsed.data,
    });
    if (result.count !== 1) return NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    console.error("[hosted-agent] setup not saved", (error as Error)?.name ?? "Error");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
