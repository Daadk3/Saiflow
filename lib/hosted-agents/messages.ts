/**
 * Recent conversation lines for the owner's view in /dashboard/agents.
 *
 * Bounded: after each exchange only the newest MESSAGE_HISTORY_KEEP lines of
 * that instance are kept. Content is stored for the owner and never logged.
 * Writing here is best effort: a failure never takes back a reply the
 * customer already has.
 */

import type { HostedAgentChannel } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MESSAGE_HISTORY_KEEP } from "@/lib/hosted-agents/config";

export async function recordExchange(input: {
  instanceId: string;
  channel: HostedAgentChannel;
  conversationId: string;
  userText: string;
  assistantText: string;
}): Promise<void> {
  try {
    const now = Date.now();
    await prisma.hostedAgentMessage.createMany({
      data: [
        {
          instanceId: input.instanceId,
          channel: input.channel,
          conversationId: input.conversationId,
          role: "USER",
          content: input.userText,
          createdAt: new Date(now),
        },
        {
          instanceId: input.instanceId,
          channel: input.channel,
          conversationId: input.conversationId,
          role: "ASSISTANT",
          content: input.assistantText,
          // One millisecond later, so the pair always reads in order.
          createdAt: new Date(now + 1),
        },
      ],
    });
    await prisma.$executeRaw`
      DELETE FROM "HostedAgentMessage"
      WHERE "instanceId" = ${input.instanceId}
        AND "id" NOT IN (
          SELECT "id" FROM "HostedAgentMessage"
          WHERE "instanceId" = ${input.instanceId}
          ORDER BY "createdAt" DESC
          LIMIT ${MESSAGE_HISTORY_KEEP}
        )`;
  } catch (error) {
    console.error("[hosted-agent] history not saved", (error as Error)?.name ?? "Error");
  }
}

export type ConversationLine = { role: "USER" | "ASSISTANT"; content: string; createdAt: Date };
export type Conversation = {
  id: string;
  channel: HostedAgentChannel;
  lastAt: Date;
  lines: ConversationLine[];
};

/** The owner's recent conversations, newest first, lines oldest first. */
export async function recentConversations(instanceId: string, limit = 10): Promise<Conversation[]> {
  const rows = await prisma.hostedAgentMessage.findMany({
    where: { instanceId },
    orderBy: { createdAt: "desc" },
    take: MESSAGE_HISTORY_KEEP,
    select: { conversationId: true, channel: true, role: true, content: true, createdAt: true },
  });
  const byId = new Map<string, Conversation>();
  for (const row of rows) {
    const key = `${row.channel}:${row.conversationId}`;
    let conversation = byId.get(key);
    if (!conversation) {
      if (byId.size >= limit) continue;
      conversation = { id: key, channel: row.channel, lastAt: row.createdAt, lines: [] };
      byId.set(key, conversation);
    }
    conversation.lines.unshift({ role: row.role, content: row.content, createdAt: row.createdAt });
  }
  return [...byId.values()];
}
