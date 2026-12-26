/**
 * Simple in-memory rate limiter for API routes
 * For production at scale, consider using Redis-based rate limiting
 */

import { createHash } from "node:crypto";

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

// Clean up expired entries every 5 minutes.
const cleanupTimer: unknown = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetTime < now) {
      rateLimitStore.delete(key);
    }
  }
}, 5 * 60 * 1000);
// The timer must never be the only thing keeping a process alive: a route
// test that imports this module would otherwise never exit. A running server
// keeps the process alive on its own, so nothing is lost in production.
if (typeof (cleanupTimer as { unref?: unknown }).unref === "function") {
  (cleanupTimer as { unref: () => void }).unref();
}

interface RateLimitConfig {
  windowMs: number; // Time window in milliseconds
  maxRequests: number; // Max requests per window
}

interface RateLimitResult {
  success: boolean;
  remaining: number;
  resetTime: number;
}

export function rateLimit(
  identifier: string,
  config: RateLimitConfig
): RateLimitResult {
  const now = Date.now();
  const entry = rateLimitStore.get(identifier);

  // If no entry or window expired, create new entry
  if (!entry || entry.resetTime < now) {
    const newEntry: RateLimitEntry = {
      count: 1,
      resetTime: now + config.windowMs,
    };
    rateLimitStore.set(identifier, newEntry);
    return {
      success: true,
      remaining: config.maxRequests - 1,
      resetTime: newEntry.resetTime,
    };
  }

  // Increment count
  entry.count++;

  // Check if over limit
  if (entry.count > config.maxRequests) {
    return {
      success: false,
      remaining: 0,
      resetTime: entry.resetTime,
    };
  }

  return {
    success: true,
    remaining: config.maxRequests - entry.count,
    resetTime: entry.resetTime,
  };
}

/**
 * A per-account limiter key that is not the account.
 *
 * Creation limits are keyed by who is signed in, not by IP, because the
 * quota they protect (file scans, founder emails) is spent per account.
 * The address itself never enters the store: a short digest identifies the
 * account just as well and leaves nothing to leak from a memory dump.
 */
export function accountKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 16);
}

/** Whole seconds until the window resets, never below one, for a Retry-After header. */
export function retryAfterSeconds(resetTime: number, now: number = Date.now()): number {
  return Math.max(1, Math.ceil((resetTime - now) / 1000));
}

/**
 * Get client IP from request headers
 */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0].trim();
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

/**
 * Pre-configured rate limiters for common use cases
 */
export const rateLimiters = {
  // Auth endpoints: 5 requests per minute
  auth: (ip: string) =>
    rateLimit(`auth:${ip}`, { windowMs: 60 * 1000, maxRequests: 5 }),

  // Signup: 3 requests per hour (prevent mass account creation)
  signup: (ip: string) =>
    rateLimit(`signup:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 3 }),

  // Password reset: 3 requests per hour
  passwordReset: (ip: string) =>
    rateLimit(`password-reset:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 3 }),

  // Payout bank details: 10 saves per hour (they change rarely)
  payoutAccount: (ip: string) =>
    rateLimit(`payout-account:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 10 }),

  // Payment gateway documents: 20 saves per hour. An owner saves a handful
  // of times; nobody needs more.
  paymentDocuments: (ip: string) =>
    rateLimit(`payment-documents:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 20 }),

  // General API: 100 requests per minute
  api: (ip: string) =>
    rateLimit(`api:${ip}`, { windowMs: 60 * 1000, maxRequests: 100 }),

  // Product reports: 5 per hour (genuine abuse reports are rare; spam is not)
  report: (ip: string) =>
    rateLimit(`report:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  // Buyer reviews: a person writes one review, then maybe edits it. Ten an
  // hour per address is enough for mistakes and not enough to stuff a page.
  review: (ip: string) =>
    rateLimit(`review:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 10 }),

  // The same cap per buyer, so a shared network cannot be the only limit
  // and one buyer cannot spend the IP budget of everyone behind it.
  reviewAccount: (account: string) =>
    rateLimit(`review-account:${account}`, { windowMs: 60 * 60 * 1000, maxRequests: 10 }),

  // A seller reporting a review on their own product. Separate from product
  // reports so the two queues do not eat each other's allowance.
  reviewReport: (ip: string) =>
    rateLimit(`review-report:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  // Checkout: 15 per 10 minutes. A real buyer clicks once, or a handful of
  // times across a cancelled hosted page and a retry. Every call past the
  // gates writes an attempt row and asks the payment provider for a session,
  // which is exactly what an abuser would be spending.
  checkout: (ip: string) =>
    rateLimit(`checkout:${ip}`, { windowMs: 10 * 60 * 1000, maxRequests: 15 }),

  // Store creation: 3 per hour per account (see accountKey). A creator opens
  // one store, perhaps a second. Every store emails the founder, so this is
  // what keeps one account from spending the notification quota.
  createShop: (account: string) =>
    rateLimit(`create-shop:${account}`, { windowMs: 60 * 60 * 1000, maxRequests: 3 }),

  // Product creation: 20 per hour per account. Listing a catalogue fits
  // comfortably; every product past the gates schedules a file scan and, once
  // it passes, an email to the founder, which is exactly what an abuser would
  // be spending. The founder bot uses this same limiter, so the dashboard and
  // the bot share one catalogue budget.
  createProduct: (account: string) =>
    rateLimit(`create-product:${account}`, { windowMs: 60 * 60 * 1000, maxRequests: 20 }),

  // Founder bot, once the bearer has matched: 60 requests an hour for the
  // one founder account. Reads and writes share it. Store and product
  // creation also spend createShop / createProduct, which stay the tighter
  // caps on those writes.
  founderBot: (account: string) =>
    rateLimit(`founder-bot:${account}`, { windowMs: 60 * 60 * 1000, maxRequests: 60 }),

  // Wrong or missing bearer tokens, per IP, so guessing the token cannot run
  // unbounded. The token itself is never the key.
  founderBotAuth: (ip: string) =>
    rateLimit(`founder-bot-auth:${ip}`, { windowMs: 10 * 60 * 1000, maxRequests: 30 }),

  // Seller early-access sign-ups. A person types one address. Five an hour
  // per network, and five per address, is enough for a typo and a retry.
  sellerWaitlist: (ip: string) =>
    rateLimit(`seller-waitlist:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  sellerWaitlistEmail: (email: string) =>
    rateLimit(`seller-waitlist-email:${email}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  // "Notify me" on /agents. Same budget as the seller list: five an hour per
  // network and five per address.
  agentWaitlist: (ip: string) =>
    rateLimit(`agent-waitlist:${ip}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  // Discount code checks (the checkout page's Apply button, and any checkout
  // request that carries a code): 20 per 10 minutes per address. A buyer
  // applies one code and pays; guessing codes needs thousands of tries. The
  // answer to a wrong code is the same whatever was wrong with it.
  discountCheck: (ip: string) =>
    rateLimit(`discount-check:${ip}`, { windowMs: 10 * 60 * 1000, maxRequests: 20 }),

  // The same guesses spread over many addresses still land on one shop:
  // 300 checks per 10 minutes per shop, far above real use.
  discountCheckShop: (shopId: string) =>
    rateLimit(`discount-check-shop:${shopId}`, { windowMs: 10 * 60 * 1000, maxRequests: 300 }),

  agentWaitlistEmail: (email: string) =>
    rateLimit(`agent-waitlist-email:${email}`, { windowMs: 60 * 60 * 1000, maxRequests: 5 }),

  // Hosted مجيب public chat (/a/<slug>): 20 messages per 10 minutes per
  // address, and 60 per 10 minutes per agent instance however many
  // addresses ask. In memory and per serverless instance, so this shapes
  // traffic only. The spend control is in the database: the quota and the
  // daily ceiling in lib/hosted-agents/quota.
  hostedAgentIp: (ip: string) =>
    rateLimit(`hosted-agent-ip:${ip}`, { windowMs: 10 * 60 * 1000, maxRequests: 20 }),

  hostedAgentInstance: (instanceId: string) =>
    rateLimit(`hosted-agent-instance:${instanceId}`, { windowMs: 10 * 60 * 1000, maxRequests: 60 }),

  // The owner's test chat and settings, per account (see accountKey).
  hostedAgentOwner: (account: string) =>
    rateLimit(`hosted-agent-owner:${account}`, { windowMs: 10 * 60 * 1000, maxRequests: 60 }),
};
