/**
 * The message quota, counted in the database.
 *
 * lib/rate-limit.ts is in memory, per serverless instance and reset on a
 * cold start: fine for shaping traffic, never a spend control
 * (lib/ai/usage.ts). Every AI reply here costs money, so one message is
 * reserved in Postgres BEFORE the provider is called, and given back if the
 * call fails (the day's count only when nothing was billed; see refundMessage).
 *
 * A reservation is one transaction with two conditional writes:
 *
 * 1. the day's counter for this instance goes up by one only while it is
 *    below DAILY_MESSAGE_CEILING (INSERT ... ON CONFLICT DO UPDATE ... WHERE,
 *    which locks the row and re-checks the condition on its latest version);
 * 2. messagesUsed goes up by one only while it is below messagesTotal (and,
 *    for the public chat, only while the link is enabled):
 *
 *      UPDATE "HostedAgentInstance" SET "messagesUsed" = "messagesUsed" + 1
 *      WHERE id = $1 AND "messagesUsed" < "messagesTotal" [AND "publicEnabled" = true]
 *
 * The caller continues only if exactly one row was updated. Postgres
 * serialises concurrent updates of one row and re-evaluates the WHERE
 * clause for each, so any number of parallel reservations can never take
 * messagesUsed past messagesTotal; the CHECK constraint in the migration
 * refuses it as a last line. If step 2 matches nothing, the transaction is
 * rolled back, so step 1's increment is undone too.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DAILY_MESSAGE_CEILING, riyadhDay } from "@/lib/hosted-agents/config";

export type Reservation = { instanceId: string; day: string };

export type ReserveResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; reason: "daily_ceiling" | "exhausted" | "unavailable" };

class ReservationRefused extends Error {
  readonly reason: "exhausted" | "unavailable";
  constructor(reason: "exhausted" | "unavailable") {
    super(reason);
    this.reason = reason;
    this.name = "ReservationRefused";
  }
}

export async function reserveMessage(
  instanceId: string,
  opts: { requirePublic: boolean; day?: string },
): Promise<ReserveResult> {
  const day = opts.day ?? riyadhDay();
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const daily = await tx.$queryRaw<{ count: number }[]>`
        INSERT INTO "HostedAgentDailyUsage" ("instanceId", "day", "count")
        VALUES (${instanceId}, ${day}, 1)
        ON CONFLICT ("instanceId", "day") DO UPDATE
          SET "count" = "HostedAgentDailyUsage"."count" + 1
          WHERE "HostedAgentDailyUsage"."count" < ${DAILY_MESSAGE_CEILING}
        RETURNING "count"`;
      if (daily.length !== 1) return { ok: false, reason: "daily_ceiling" } as const;

      const updated = opts.requirePublic
        ? await tx.$executeRaw`
            UPDATE "HostedAgentInstance" SET "messagesUsed" = "messagesUsed" + 1
            WHERE "id" = ${instanceId} AND "messagesUsed" < "messagesTotal" AND "publicEnabled" = true`
        : await tx.$executeRaw`
            UPDATE "HostedAgentInstance" SET "messagesUsed" = "messagesUsed" + 1
            WHERE "id" = ${instanceId} AND "messagesUsed" < "messagesTotal"`;
      if (updated !== 1) {
        const row = await tx.hostedAgentInstance.findUnique({
          where: { id: instanceId },
          select: { publicEnabled: true },
        });
        // Throwing rolls the day's increment back with everything else.
        throw new ReservationRefused(!row || (opts.requirePublic && !row.publicEnabled) ? "unavailable" : "exhausted");
      }
      return { ok: true, reservation: { instanceId, day } } as const;
    });
  } catch (error) {
    if (error instanceof ReservationRefused) return { ok: false, reason: error.reason };
    throw error;
  }
}

/**
 * Gives one reserved message back after a failed AI call. Never takes a
 * counter below zero. A failure here is logged (identifiers only) and
 * swallowed: the customer already gets an error, and the worst case is one
 * message spent on a reply that never came.
 *
 * The buyer's message always comes back. The day's count comes back only
 * with releaseDaily, which the caller sets when the provider refused the
 * request outright (nothing generated, nothing billed). A timeout or an
 * empty, truncated or refused answer may still have been billed, so it keeps
 * its place under DAILY_MESSAGE_CEILING: otherwise a visitor who can make
 * replies fail on purpose gets paid AI calls with no durable cap at all.
 */
export async function refundMessage(reservation: Reservation, opts: { releaseDaily: boolean }): Promise<boolean> {
  try {
    const giveBackMessage = prisma.$executeRaw`
      UPDATE "HostedAgentInstance" SET "messagesUsed" = "messagesUsed" - 1
      WHERE "id" = ${reservation.instanceId} AND "messagesUsed" > 0`;
    if (!opts.releaseDaily) {
      await giveBackMessage;
      return true;
    }
    await prisma.$transaction([
      giveBackMessage,
      prisma.$executeRaw`
        UPDATE "HostedAgentDailyUsage" SET "count" = "count" - 1
        WHERE "instanceId" = ${reservation.instanceId} AND "day" = ${reservation.day} AND "count" > 0`,
    ]);
    return true;
  } catch (error) {
    console.error("[hosted-agent] refund failed", (error as Error)?.name ?? "Error");
    return false;
  }
}
