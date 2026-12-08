/**
 * Customer Service kit launch mail.
 *
 * The eight kits live in kits/ as files. The agent pages do not sell them,
 * and this mail does not hand out a file. It points each person on the
 * customer-service notify list to the kit's normal public product page,
 * where they can buy it at the price on the product record.
 *
 * A message goes out only when all of these hold:
 * - the approved product's slug is CUSTOMER_SERVICE_KIT_PRODUCT_SLUG, and it
 *   belongs to the founder's own shop: the shop's slug is KIT_LAUNCH_SHOP_SLUG
 *   AND its id equals the KIT_LAUNCH_SHOP_ID env var. A slug can be renamed
 *   or taken over; the id cannot. If the env var is unset, nothing is sent;
 * - the shop's sales switch (Shop.salesEnabled) is on, so the link leads to a
 *   page where the kit can actually be bought;
 * - the product is approved and active, and its file passed the safety check;
 * - the moderation history holds exactly one APPROVED entry (the one just
 *   written). A product that was approved before, then edited and approved
 *   again, does not mail the list a second time;
 * - the deployment is production (VERCEL_ENV === "production"). On Preview
 *   or local it logs what it would send and sends nothing.
 *
 * Recipients get one message each, so nobody sees another person's address.
 * Messages are spaced out so the mail provider's rate limit is not hit. A
 * failed message is logged and skipped; the list is never retried as a whole.
 *
 * The mail states no price, discount or date. The product page shows the
 * price from the product record.
 */

import { prisma } from "@/lib/prisma";
import { isDeliverableSafe } from "@/lib/file-safety";
import { productUrl } from "@/lib/site-url";
import { NEUTRAL_SHOP_SLUG } from "@/lib/shop-slug";
import type { NotificationMessage, NotifyOutcome } from "@/lib/notify";

/**
 * The founder's own shop (Sahab Store). The only shop whose product can
 * trigger the launch mail. Its old slug, daad-s-store, is not accepted:
 * once the row moved, that name is free for another shop to take.
 */
export const KIT_LAUNCH_SHOP_SLUG = NEUTRAL_SHOP_SLUG;

/**
 * Env var holding the founder shop's id (Shop.id). Required on top of the
 * slug check. Unset or empty means the launch mail never goes out.
 */
export const KIT_LAUNCH_SHOP_ID_ENV = "KIT_LAUNCH_SHOP_ID";

/** The only product slug, inside KIT_LAUNCH_SHOP_SLUG, that launches the kit. */
export const CUSTOMER_SERVICE_KIT_PRODUCT_SLUG = "agent-kit-customer-service";

export const CUSTOMER_SERVICE_AGENT_SLUG = "customer-service";

/** Pause between two messages. Resend's default limit is 2 requests a second. */
export const LAUNCH_SEND_PAUSE_MS = 600;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** The bilingual launch message. The address is the only recipient. */
export function customerServiceLaunchMessage(input: { to: string; productPageUrl: string }): NotificationMessage {
  return {
    kind: "agent_kit_launch",
    ref: CUSTOMER_SERVICE_AGENT_SLUG,
    to: [input.to],
    subject: "حزمة موظف خدمة العملاء متاحة الآن | The Customer Service kit is now available",
    heading: {
      ar: "حزمة موظف خدمة العملاء متاحة الآن",
      en: "The Customer Service kit is now available",
    },
    lines: [
      {
        ar: "طلبت أن نخبرك عند إطلاق هذه الحزمة. الرابط يفتح صفحتها في متجر ساي فلو، وفيها التفاصيل والسعر وطريقة الشراء.",
        en: "You asked us to tell you when this kit launched. The link opens its page in the SaiFlow store, with the details, the price, and how to buy it.",
      },
      {
        ar: "الحزمة تعليمات تلصقها في أداة الذكاء الاصطناعي التي تستخدمها. أنت تلصق رسالة الزائر وتنسخ الرد، والمساعد لا يتحدث مع الزوار وحده.",
        en: "The kit is a set of instructions you paste into your AI tool. You paste in a visitor's message and copy the reply out; the assistant does not talk to visitors by itself.",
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Send the Customer Service launch note, or do nothing.
 *
 * Called after an approval and its ModerationEvent row are committed.
 * `pauseMs` is only for tests.
 */
export async function notifyCustomerServiceKitLaunch(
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
    if (
      !product ||
      product.slug !== CUSTOMER_SERVICE_KIT_PRODUCT_SLUG ||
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
      where: { agentSlug: CUSTOMER_SERVICE_AGENT_SLUG },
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
        `[agent-kit] event=launch dry_run=true would_send=${emails.length} link=${pageUrl} env=${process.env.VERCEL_ENV || "local"}`,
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
        outcome = await sendNotification(customerServiceLaunchMessage({ to: emails[i], productPageUrl: pageUrl }));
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
      `[agent-kit] event=launch outcome=${sent > 0 ? "ok" : "failed"} sent=${sent} failed=${failed} ref=${CUSTOMER_SERVICE_AGENT_SLUG}`,
    );
    if (sent === 0) return { ok: false, reason: "provider_error" };
    return { ok: true, recipients: sent, failed };
  } catch (error) {
    console.warn("[agent-kit] launch skipped", (error as Error)?.name ?? "Error");
    return { ok: false, reason: "threw" };
  }
}
