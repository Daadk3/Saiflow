/**
 * Agent kit launch mail, one per kit.
 *
 * The eight kits live in kits/ as files, and each is sold as its own product
 * in the founder's shop (lib/agents/kit-products). The agent pages do not
 * hand out a file, and neither does this mail. It points each person on one
 * agent's notify list to that agent's kit, on the kit's normal public
 * product page, where they can buy it at the price on the product record.
 *
 * A message goes out only when all of these hold:
 * - the approved product's slug is one of KIT_PRODUCT_SLUGS, and it belongs
 *   to the founder's own shop: the shop's slug is KIT_LAUNCH_SHOP_SLUG AND
 *   its id equals the KIT_LAUNCH_SHOP_ID env var. A slug can be renamed or
 *   taken over; the id cannot. If the env var is unset, nothing is sent;
 * - the shop's sales switch (Shop.salesEnabled) is on, so the link leads to a
 *   page where the kit can actually be bought;
 * - the product is approved and active, and its file passed the safety check;
 * - the moderation history holds exactly one APPROVED entry (the one just
 *   written). A product that was approved before, then edited and approved
 *   again, does not mail the list a second time;
 * - the deployment is production (VERCEL_ENV === "production"). On Preview
 *   or local it logs what it would send and sends nothing.
 *
 * Recipients are only the notify list of the agent that product belongs to
 * (the Sales kit mails the sales list, never another agent's list). They get
 * one message each, so nobody sees another person's address. Messages are
 * spaced out so the mail provider's rate limit is not hit. A failed message
 * is logged and skipped; the list is never retried as a whole.
 *
 * The mail states no price, discount or date. The product page shows the
 * price from the product record.
 */

import { prisma } from "@/lib/prisma";
import { isDeliverableSafe } from "@/lib/file-safety";
import { productUrl } from "@/lib/site-url";
import { getAgent, type Agent } from "@/components/agents/agents-data";
import {
  KIT_LAUNCH_SHOP_ID_ENV,
  KIT_LAUNCH_SHOP_SLUG,
  KIT_PRODUCT_SLUGS,
  agentIdForKitSlug,
} from "@/lib/agents/kit-products";
import type { NotificationMessage, NotifyOutcome } from "@/lib/notify";

export { KIT_LAUNCH_SHOP_ID_ENV, KIT_LAUNCH_SHOP_SLUG, KIT_PRODUCT_SLUGS, agentIdForKitSlug };

export const CUSTOMER_SERVICE_AGENT_SLUG = "customer-service";

/** The Customer Service kit's product slug, inside KIT_LAUNCH_SHOP_SLUG. */
export const CUSTOMER_SERVICE_KIT_PRODUCT_SLUG = KIT_PRODUCT_SLUGS[CUSTOMER_SERVICE_AGENT_SLUG];

/** Pause between two messages. Resend's default limit is 2 requests a second. */
export const LAUNCH_SEND_PAUSE_MS = 600;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Harakat, shadda, sukun and dagger alef: the mail carries no tashkeel. */
const TASHKEEL = /[\u064B-\u065F\u0670]/g;

export type KitLaunchResult =
  | { ok: true; recipients: number; failed: number }
  | { ok: true; dryRun: true; wouldSend: number; productUrl: string }
  | {
      ok: false;
      reason:
        | "nothing_to_send"
        | "wrong_shop"
        | "shop_id_unset"
        | "sales_off"
        | "already_launched"
        | "file_not_ready"
        | "no_recipients"
        | "unconfigured"
        | "provider_error"
        | "threw";
    };

/**
 * The bilingual launch message for one agent's kit, built from that agent's
 * own names. The address is the only recipient.
 */
export function agentKitLaunchMessage(input: {
  agent: Pick<Agent, "id" | "nameAr" | "nameEn">;
  to: string;
  productPageUrl: string;
}): NotificationMessage {
  const nameAr = input.agent.nameAr.replace(TASHKEEL, "");
  const headingAr = `حزمة ${nameAr} متاحة الآن`;
  const headingEn = `The ${input.agent.nameEn} kit is now available`;
  return {
    kind: "agent_kit_launch",
    ref: input.agent.id,
    to: [input.to],
    subject: `${headingAr} | ${headingEn}`,
    heading: { ar: headingAr, en: headingEn },
    lines: [
      {
        ar: "طلبت أن نخبرك عند إطلاق هذه الحزمة. الرابط يفتح صفحتها في متجر ساي فلو، وفيها التفاصيل والسعر وطريقة الشراء.",
        en: "You asked us to tell you when this kit launched. The link opens its page in the SaiFlow store, with the details, the price, and how to buy it.",
      },
      {
        ar: "الحزمة تعليمات تلصقها في أداة الذكاء الاصطناعي التي تستخدمها. المساعد لا يعمل وحده: أنت تقرأ ما يكتبه وتقرر ما تستخدمه.",
        en: "The kit is a set of instructions you paste into your AI tool. The assistant does not act by itself: you read what it writes and decide what to use.",
      },
      {
        ar: "استخدمنا بريدك لأنك طلبت هذا التنبيه، ولن نراسلك عن هذه الحزمة مرة أخرى.",
        en: "We used your email because you asked for this note. We will not email you about this kit again.",
      },
    ],
    link: {
      url: input.productPageUrl,
      label: { ar: "افتح صفحة الحزمة", en: "Open the kit page" },
    },
  };
}

/** The Customer Service message, kept for callers of the old name. */
export function customerServiceLaunchMessage(input: { to: string; productPageUrl: string }): NotificationMessage {
  return agentKitLaunchMessage({ ...input, agent: getAgent(CUSTOMER_SERVICE_AGENT_SLUG)! });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Send the launch note for the kit this product is, or do nothing.
 *
 * Called after an approval and its ModerationEvent row are committed.
 * `pauseMs` is only for tests.
 */
export async function notifyAgentKitLaunch(
  input: { productId: string },
  options: { pauseMs?: number } = {},
): Promise<KitLaunchResult> {
  try {
    const product = await prisma.product.findUnique({
      where: { id: input.productId },
      select: {
        slug: true,
        isActive: true,
        moderationStatus: true,
        fileKey: true,
        fileScanStatus: true,
        fileScanKey: true,
        shop: { select: { id: true, slug: true, isActive: true, salesEnabled: true } },
      },
    });
    // The agent this kit belongs to. Any slug outside the eight sends nothing.
    const agentId = agentIdForKitSlug(product?.slug);
    const agent = agentId ? getAgent(agentId) : undefined;
    if (
      !product ||
      !agent ||
      product.slug !== KIT_PRODUCT_SLUGS[agent.id] ||
      product.moderationStatus !== "APPROVED" ||
      product.isActive === false
    ) {
      return { ok: false, reason: "nothing_to_send" };
    }
    const launchShopId = process.env[KIT_LAUNCH_SHOP_ID_ENV]?.trim();
    if (!launchShopId) {
      console.warn(`[agent-kit] kit launch skipped: ${KIT_LAUNCH_SHOP_ID_ENV} is not set`);
      return { ok: false, reason: "shop_id_unset" };
    }
    if (
      !product.shop ||
      product.shop.slug !== KIT_LAUNCH_SHOP_SLUG ||
      product.shop.id !== launchShopId ||
      product.shop.isActive === false
    ) {
      return { ok: false, reason: "wrong_shop" };
    }
    if (product.shop.salesEnabled !== true) {
      console.log("[agent-kit] kit launch skipped: sales not enabled");
      return { ok: false, reason: "sales_off" };
    }
    if (!isDeliverableSafe(product)) return { ok: false, reason: "file_not_ready" };

    // Send once: the approval that called us wrote one APPROVED row. Any
    // other APPROVED row means this product launched before. No row at all
    // means this was not called from a recorded approval.
    const approvals = await prisma.moderationEvent.count({
      where: { productId: input.productId, action: "APPROVED" },
    });
    if (approvals !== 1) return { ok: false, reason: "already_launched" };

    const rows = await prisma.agentWaitlist.findMany({
      // This agent's list only, never another agent's.
      where: { agentSlug: agent.id },
      select: { email: true },
    });
    const emails = [
      ...new Set(
        rows.map((row) => row.email.trim().toLowerCase()).filter((email) => EMAIL.test(email) && email.length <= 254),
      ),
    ];
    if (emails.length === 0) return { ok: false, reason: "no_recipients" };

    const pageUrl = productUrl(product.shop.slug, product.slug);

    if (process.env.VERCEL_ENV !== "production") {
      console.log(
        `[agent-kit] event=launch dry_run=true would_send=${emails.length} ref=${agent.id} link=${pageUrl} env=${process.env.VERCEL_ENV || "local"}`,
      );
      return { ok: true, dryRun: true, wouldSend: emails.length, productUrl: pageUrl };
    }

    const { sendNotification } = await import("@/lib/notify");
    if (typeof sendNotification !== "function") return { ok: false, reason: "unconfigured" };

    const pauseMs = options.pauseMs ?? LAUNCH_SEND_PAUSE_MS;
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < emails.length; i += 1) {
      if (i > 0 && pauseMs > 0) await sleep(pauseMs);
      let outcome: NotifyOutcome;
      try {
        outcome = await sendNotification(agentKitLaunchMessage({ agent, to: emails[i], productPageUrl: pageUrl }));
      } catch {
        outcome = { ok: false, reason: "threw" };
      }
      if (outcome.ok) {
        sent += 1;
      } else {
        failed += 1;
        // The position in the list, never the address. No retry.
        console.warn(`[agent-kit] event=launch_message outcome=failed index=${i} reason=${outcome.reason}`);
      }
    }
    console.log(
      `[agent-kit] event=launch outcome=${sent > 0 ? "ok" : "failed"} sent=${sent} failed=${failed} ref=${agent.id}`,
    );
    if (sent === 0) return { ok: false, reason: "provider_error" };
    return { ok: true, recipients: sent, failed };
  } catch (error) {
    console.warn("[agent-kit] launch skipped", (error as Error)?.name ?? "Error");
    return { ok: false, reason: "threw" };
  }
}

/** The old name, kept so existing callers keep working. */
export const notifyCustomerServiceKitLaunch = notifyAgentKitLaunch;
