/**
 * The hosted مجيب (Customer Service) pass: constants and pure rules.
 *
 * A buyer pays once for the pass product in the founder shop, sets up their
 * business details in /dashboard/agents, and shares /a/<publicSlug> with
 * their own customers. Every reply, test or public, spends one message.
 *
 * The pass is a normal FILE product (a short "how to start" guide), so no
 * payment, moderation or delivery rule changes for it. It is told apart from
 * every other product by its fixed slug AND the founder shop (slug and the
 * KIT_LAUNCH_SHOP_ID env var), exactly like the agent kits. Its price lives
 * on the product record only.
 *
 * No database access in this file, so client components and tests can
 * import it.
 */

import { KIT_LAUNCH_SHOP_SLUG, founderShopId } from "@/lib/agents/kit-products";

/** The pass product's slug, inside the founder shop. Separate from agent-kit-*. */
export const HOSTED_PASS_PRODUCT_SLUG = "hosted-agent-mujeeb";

/** The catalog agent the pass hosts (components/agents/agents-data). */
export const HOSTED_AGENT_SLUG = "customer-service";

/** Messages one paid order adds. Buying again tops up by the same amount. */
export const MESSAGES_PER_PURCHASE = 300;

/**
 * Durable ceiling per instance per Riyadh calendar day, test and public
 * together. The in-memory limiter resets on cold starts, so this is what
 * stops a burst from spending a buyer's whole pass in one day.
 */
export const DAILY_MESSAGE_CEILING = 100;

/** Owner setup limits, enforced by zod on the server (lib/hosted-agents/setup). */
export const SETUP_LIMITS = {
  businessName: 120,
  offer: 1000,
  details: 6000,
  handoffContact: 200,
} as const;

/** Chat limits. */
export const CHAT_LIMITS = {
  /** One customer message. */
  messageChars: 1000,
  /** Earlier turns sent to the model. */
  historyTurns: 10,
  /** Each earlier turn, cut to this length. */
  historyChars: 1000,
  /** Visible answer budget. */
  maxOutputTokens: 500,
} as const;

/** Conversation lines kept per instance for the owner's view. */
export const MESSAGE_HISTORY_KEEP = 200;

export const HOSTED_TONES = ["saudi_friendly", "formal_ar", "english"] as const;
export type HostedTone = (typeof HOSTED_TONES)[number];

/** The site the public link and embed snippet point at. */
export const PUBLIC_SITE_ORIGIN = "https://www.saiflow.io";

/** Trimmed, lower-cased address; empty string when missing. */
export function normalizeOwnerEmail(email: string | null | undefined): string {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

/** A public slug as newPublicSlug (lib/hosted-agents/ids) makes it. Anything else is unknown. */
export function isWellFormedPublicSlug(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

/** A conversation id the chat page makes per visit. */
export function isWellFormedConversationId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

/** "YYYY-MM-DD" for the calendar day in Asia/Riyadh (UTC+3, no DST). */
export function riyadhDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export type PassProductFacts = {
  slug: string | null | undefined;
  shop: { id: string; slug: string } | null | undefined;
};

/**
 * True only for the pass product in the founder shop. With
 * KIT_LAUNCH_SHOP_ID unset or blank, nothing is the pass.
 */
export function isPassProduct(product: PassProductFacts | null | undefined): boolean {
  const shopId = founderShopId();
  if (!shopId || !product?.shop) return false;
  return (
    product.slug === HOSTED_PASS_PRODUCT_SLUG &&
    product.shop.slug === KIT_LAUNCH_SHOP_SLUG &&
    product.shop.id === shopId
  );
}

/** The pass's public product page, on the same site the visitor is on. */
export function passProductPath(): string {
  return `/shop/${encodeURIComponent(KIT_LAUNCH_SHOP_SLUG)}/product/${encodeURIComponent(HOSTED_PASS_PRODUCT_SLUG)}`;
}

export function publicChatUrl(publicSlug: string): string {
  return `${PUBLIC_SITE_ORIGIN}/a/${encodeURIComponent(publicSlug)}`;
}

export function embedSnippet(publicSlug: string): string {
  return `<iframe src="${publicChatUrl(publicSlug)}?embed=1" width="100%" height="600" style="border:0" loading="lazy"></iframe>`;
}
