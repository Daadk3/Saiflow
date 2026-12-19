/**
 * Messages for a paid pass order, granted inside the fulfilment transaction.
 *
 * Called by both payment paths in the same prisma.$transaction that creates
 * the Order (app/api/webhooks/geidea/route.ts fulfil, and
 * lib/payments/paypal/fulfil.ts fulfil), right after the Order row exists.
 * It does nothing for any product but the pass (lib/hosted-agents/config
 * isPassProduct), and nothing at all while KIT_LAUNCH_SHOP_ID is unset.
 *
 * Idempotent three ways:
 * - a repeated callback, or a capture-plus-webhook race, finds the attempt
 *   already PAID and returns "already_fulfilled" before an Order (and so
 *   before this helper) is reached;
 * - HostedAgentGrant.orderId is unique, and the grant is inserted with
 *   ON CONFLICT DO NOTHING, so one order can add its messages once;
 * - the messages are added only after that insert reported a new row.
 *
 * Every statement is written so it cannot raise a unique violation inside
 * the transaction: a Postgres error there would abort the whole
 * transaction, Order included. The instance is created with
 * INSERT ... ON CONFLICT ("ownerEmail","agentSlug"), so two first purchases
 * by the same address at the same moment both land on one row.
 *
 * Nothing in the Order is read beyond its id, product and buyer address, and
 * nothing in it is changed. Logs carry identifiers only.
 */

import type { Prisma } from "@prisma/client";
import { founderShopId } from "@/lib/agents/kit-products";
import { redactId } from "@/lib/redact-id";
import {
  HOSTED_AGENT_SLUG,
  MESSAGES_PER_PURCHASE,
  isPassProduct,
  normalizeOwnerEmail,
} from "@/lib/hosted-agents/config";
import { newPublicSlug, newRowId } from "@/lib/hosted-agents/ids";

/** The parts of a transaction client this helper uses. */
export type GrantTx = Pick<Prisma.TransactionClient, "product" | "hostedAgentGrant" | "$queryRaw" | "$executeRaw">;

export type GrantOrder = {
  id: string;
  productId: string;
  customerEmail: string | null | undefined;
};

export type GrantOutcome =
  | { granted: true; instanceId: string; messages: number }
  | { granted: false; reason: "not_pass" | "no_email" | "already_granted" };

export async function grantHostedAgentForOrder(tx: GrantTx, order: GrantOrder): Promise<GrantOutcome> {
  // No founder shop configured: nothing is the pass. Checked before any
  // query, so every other order costs nothing.
  if (!founderShopId()) return { granted: false, reason: "not_pass" };

  const product = await tx.product.findUnique({
    where: { id: order.productId },
    select: { slug: true, shop: { select: { id: true, slug: true } } },
  });
  if (!isPassProduct(product)) return { granted: false, reason: "not_pass" };

  const ownerEmail = normalizeOwnerEmail(order.customerEmail);
  if (!ownerEmail) {
    // The Order stands; the founder grants by hand. Identifiers only.
    console.warn("[hosted-agent] grant needs manual handling", {
      reason: "no_buyer_email",
      order: redactId(order.id),
      product: redactId(order.productId),
    });
    return { granted: false, reason: "no_email" };
  }

  // 1. The owner's instance, created empty if it does not exist yet.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "HostedAgentInstance" ("id", "ownerEmail", "agentSlug", "productId", "publicSlug", "updatedAt")
    VALUES (${newRowId()}, ${ownerEmail}, ${HOSTED_AGENT_SLUG}, ${order.productId}, ${newPublicSlug()}, NOW())
    ON CONFLICT ("ownerEmail", "agentSlug") DO UPDATE SET "updatedAt" = NOW()
    RETURNING "id"`;
  const instanceId = rows[0]?.id;
  if (!instanceId) throw new Error("hosted_agent_instance_missing");

  // 2. The grant. The unique orderId turns a replay into a no-op.
  const inserted = await tx.hostedAgentGrant.createMany({
    data: [{ orderId: order.id, instanceId, messages: MESSAGES_PER_PURCHASE }],
    skipDuplicates: true,
  });
  if (inserted.count !== 1) return { granted: false, reason: "already_granted" };

  // 3. The messages, only for a grant that is new.
  await tx.$executeRaw`
    UPDATE "HostedAgentInstance"
    SET "messagesTotal" = "messagesTotal" + ${MESSAGES_PER_PURCHASE}, "updatedAt" = NOW()
    WHERE "id" = ${instanceId}`;

  return { granted: true, instanceId, messages: MESSAGES_PER_PURCHASE };
}
