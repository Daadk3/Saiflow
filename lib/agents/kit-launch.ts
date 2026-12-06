/**
 * Customer Service kit launch mail.
 *
 * The eight kits live in kits/ as files. The agent pages do not sell them.
 * This module sends nothing by merely existing.
 *
 * A message goes out only when an admin approves a product whose slug is
 * exactly CUSTOMER_SERVICE_KIT_PRODUCT_SLUG, the previous status was not
 * already approved, and that product's file passes isDeliverableSafe.
 * Recipients are the customer-service notify list, one address per message,
 * so nobody sees another person's email. The link is a signed token for
 * that address. It is not a public file URL.
 *
 * Creating that product, approving it, and therefore sending the mail is a
 * later decision. This code does not upload a product and does not send
 * on import.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { isDeliverableSafe } from "@/lib/file-safety";
import { SITE_URL } from "@/lib/site-url";
import type { NotificationMessage, NotifyOutcome } from "@/lib/notify";

/** The only product slug that can launch the Customer Service kit. */
export const CUSTOMER_SERVICE_KIT_PRODUCT_SLUG = "agent-kit-customer-service";

export const CUSTOMER_SERVICE_AGENT_SLUG = "customer-service";

/** How long a launch link keeps working. */
export const KIT_LINK_TTL_DAYS = 90;

const PURPOSE = "saiflow:agent-kit-download:v1";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type KitLaunchResult =
  | { ok: true; recipients: number }
  | {
      ok: false;
      reason: "nothing_to_send" | "no_recipients" | "file_not_ready" | "unconfigured" | "provider_error" | "threw";
    };

function keyFor(secret: string): Buffer {
  return createHmac("sha256", secret).update(PURPOSE).digest();
}

function sign(secret: string, email: string, expiresAtSeconds: number): string {
  return createHmac("sha256", keyFor(secret))
    .update(`${email}.${CUSTOMER_SERVICE_AGENT_SLUG}.${expiresAtSeconds}`)
    .digest("base64url");
}

/** A link token for one notify-list address. Throws without a secret. */
export function signKitDownloadToken(
  input: { email: string; expiresAt: Date },
  secret: string | undefined,
): string {
  if (!secret) throw new Error("kit link secret missing");
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new Error("kit link email malformed");
  const exp = Math.floor(input.expiresAt.getTime() / 1000);
  const emailPart = Buffer.from(email, "utf8").toString("base64url");
  return `${emailPart}.${CUSTOMER_SERVICE_AGENT_SLUG}.${exp}.${sign(secret, email, exp)}`;
}

export type KitTokenCheck =
  | { ok: true; email: string }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "no_secret" };

/**
 * Whether `token` is a Customer Service launch link that is still in date.
 * The signature is checked before the expiry, so a forged token never learns
 * that a real link expired.
 */
export function verifyKitDownloadToken(
  token: string,
  secret: string | undefined,
  now: Date = new Date(),
): KitTokenCheck {
  if (!secret) return { ok: false, reason: "no_secret" };
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [emailPart, slug, expRaw, signature] = parts;
  if (slug !== CUSTOMER_SERVICE_AGENT_SLUG) return { ok: false, reason: "malformed" };
  if (!/^\d{1,12}$/.test(expRaw) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) {
    return { ok: false, reason: "malformed" };
  }
  let email: string;
  try {
    email = Buffer.from(emailPart, "base64url").toString("utf8").trim().toLowerCase();
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!EMAIL.test(email) || email.length > 254) return { ok: false, reason: "malformed" };
  const exp = Number(expRaw);
  const expected = sign(secret, email, exp);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad_signature" };
  if (now.getTime() > exp * 1000) return { ok: false, reason: "expired" };
  return { ok: true, email };
}

export function kitDownloadUrl(token: string): string {
  return `${SITE_URL}/api/agent-kits/${CUSTOMER_SERVICE_AGENT_SLUG}/download?t=${encodeURIComponent(token)}`;
}

/** The bilingual launch message. The address is the only recipient. */
export function customerServiceLaunchMessage(input: { to: string; downloadUrl: string }): NotificationMessage {
  return {
    kind: "agent_kit_launch",
    ref: CUSTOMER_SERVICE_AGENT_SLUG,
    to: [input.to],
    subject: "حزمة موظف خدمة العملاء جاهزة | Your Customer Service kit is ready",
    heading: {
      ar: "حزمة موظف خدمة العملاء جاهزة",
      en: "Your Customer Service kit is ready",
    },
    lines: [
      {
        ar: "طلبت أن نخبرك عند إطلاق هذه الحزمة. الرابط يفتح ملف التعليمات وورقة النشاط ودليل الإعداد.",
        en: "You asked us to tell you when this kit launched. The link opens the instructions, the blank business sheet, and the setup guide.",
      },
      {
        ar: "الصقها في ChatGPT أو Claude أو Gemini. الحزمة لا تعمل وحدها داخل SaiFlow، ولا ترسل رسائل نيابة عنك.",
        en: "Paste it into ChatGPT, Claude, or Gemini. The kit does not run by itself on SaiFlow, and it does not send messages for you.",
      },
      {
        ar: `الرابط يعمل لمدة ${KIT_LINK_TTL_DAYS} يومًا، ولهذا العنوان فقط. استخدمنا بريدك لأنك طلبت هذا التنبيه.`,
        en: `The link works for ${KIT_LINK_TTL_DAYS} days, and only for this address. We used your email because you asked for this note.`,
      },
    ],
    link: {
      url: input.downloadUrl,
      label: { ar: "افتح الحزمة", en: "Open the kit" },
    },
  };
}

/**
 * Send the Customer Service launch note, or do nothing.
 *
 * `previousStatus` is the status before this approval. A product that was
 * already approved does not mail the list again.
 */
export async function notifyCustomerServiceKitLaunch(input: {
  productId: string;
  previousStatus: string;
}): Promise<KitLaunchResult> {
  if (input.previousStatus === "APPROVED") return { ok: false, reason: "nothing_to_send" };
  try {
    const product = await prisma.product.findUnique({
      where: { id: input.productId },
      select: {
        slug: true,
        moderationStatus: true,
        fileKey: true,
        fileScanStatus: true,
        fileScanKey: true,
      },
    });
    if (
      !product ||
      product.slug !== CUSTOMER_SERVICE_KIT_PRODUCT_SLUG ||
      product.moderationStatus !== "APPROVED"
    ) {
      return { ok: false, reason: "nothing_to_send" };
    }
    if (!isDeliverableSafe(product)) return { ok: false, reason: "file_not_ready" };

    const rows = await prisma.agentWaitlist.findMany({
      where: { agentSlug: CUSTOMER_SERVICE_AGENT_SLUG },
      select: { email: true },
    });
    const emails = [...new Set(rows.map((row) => row.email.trim().toLowerCase()).filter((email) => EMAIL.test(email)))];
    if (emails.length === 0) return { ok: false, reason: "no_recipients" };

    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) return { ok: false, reason: "unconfigured" };

    const { sendNotification } = await import("@/lib/notify");
    if (typeof sendNotification !== "function") return { ok: false, reason: "unconfigured" };

    const expiresAt = new Date(Date.now() + KIT_LINK_TTL_DAYS * 24 * 60 * 60 * 1000);
    let sent = 0;
    let failed = 0;
    for (const email of emails) {
      const token = signKitDownloadToken({ email, expiresAt }, secret);
      const outcome: NotifyOutcome = await sendNotification(
        customerServiceLaunchMessage({ to: email, downloadUrl: kitDownloadUrl(token) }),
      );
      if (outcome.ok) sent += 1;
      else failed += 1;
    }
    console.log(
      `[agent-kit] event=launch outcome=${sent > 0 ? "ok" : "failed"} recipients=${sent} failed=${failed} ref=${CUSTOMER_SERVICE_AGENT_SLUG}`,
    );
    if (sent === 0) return { ok: false, reason: "provider_error" };
    return { ok: true, recipients: sent };
  } catch (error) {
    console.warn("[agent-kit] launch skipped", (error as Error)?.name ?? "Error");
    return { ok: false, reason: "threw" };
  }
}
