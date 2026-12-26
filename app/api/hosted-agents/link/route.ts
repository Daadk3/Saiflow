import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HOSTED_AGENT_SLUG } from "@/lib/hosted-agents/config";
import { newPublicSlug } from "@/lib/hosted-agents/ids";
import { ownerGate } from "@/lib/hosted-agents/owner-request";
import { isJsonRequest, readJson } from "@/lib/hosted-agents/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ action: z.enum(["pause", "resume", "regenerate"]) });

/**
 * The owner's public link: pause it, turn it back on, or replace it with a
 * new random one (the old link stops working at once). Only the signed-in
 * owner's own row.
 */
export async function POST(req: Request) {
  const gate = await ownerGate();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  if (!isJsonRequest(req)) return NextResponse.json({ error: "invalid" }, { status: 415 });
  const parsed = bodySchema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const data =
    parsed.data.action === "regenerate"
      ? { publicSlug: newPublicSlug() }
      : { publicEnabled: parsed.data.action === "resume" };
  try {
    const where = { ownerEmail: gate.email, agentSlug: HOSTED_AGENT_SLUG };
    const result = await prisma.hostedAgentInstance.updateMany({ where, data });
    if (result.count !== 1) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const row = await prisma.hostedAgentInstance.findFirst({
      where,
      select: { publicSlug: true, publicEnabled: true },
    });
    return NextResponse.json({ ok: true, ...row });
  } catch (error) {
    console.error("[hosted-agent] link not changed", (error as Error)?.name ?? "Error");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
