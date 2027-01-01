import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  /**
   * Server-side environment variables schema
   */
  server: {
    DATABASE_URL: z.string().url(),
    NEXTAUTH_SECRET: z.string().min(1),
    NEXTAUTH_URL: z.string().url().optional(),
    STRIPE_SECRET_KEY: z.string().startsWith("sk_").optional(),
    STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
    UPLOADTHING_TOKEN: z.string().min(1),
    RESEND_API_KEY: z.string().startsWith("re_"),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Comma-separated emails with moderation authority (Trust & Safety Tier 0)
    ADMIN_EMAILS: z.string().optional(),
    // AI Listing Assistant (v1). Defaults off; server-side only.
    AI_LISTING_ASSISTANT_ENABLED: z.string().optional(),
    AI_LISTING_BETA_EMAILS: z.string().optional(),
    AI_PROVIDER: z.enum(["anthropic", "openai", "mock"]).optional(),
    AI_MODEL: z.string().optional(),
    AI_API_KEY: z.string().optional(),
    // Provider-conventional key names, accepted in place of AI_API_KEY.
    OPENAI_API_KEY: z.string().optional(),
    ANTHROPIC_API_KEY: z.string().optional(),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    // Pre-launch mode. Defaults to true (fail-closed); only "false"
    // disables it. Anything else (missing, empty, "true", typos) keeps
    // pre-launch ON.
    PRE_LAUNCH_MODE: z
      .string()
      .default("true")
      .transform((v) => v !== "false"),

    // ── Geidea Checkout v2 (KSA) ───────────────────────────────────────
    // Server-side only. None of these may move to the `client` block or gain
    // a NEXT_PUBLIC_ prefix: the public key is the Basic-auth username and a
    // signature input, and the API password is the HMAC key for every request
    // and callback signature. All optional so builds and deployments without
    // Geidea configured keep validating; whatever consumes them must fail
    // closed when any is missing, exactly as checkout does for Stripe today.
    GEIDEA_MERCHANT_PUBLIC_KEY: z.string().min(1).optional(),
    GEIDEA_API_PASSWORD: z.string().min(1).optional(),
    // Regional hosts, no trailing slash. KSA is
    //   https://api.ksamerchant.geidea.net and https://www.ksamerchant.geidea.net
    // for test and production alike; the credentials decide which account.
    GEIDEA_API_BASE_URL: z.string().url().optional(),
    GEIDEA_HPP_BASE_URL: z.string().url().optional(),
    // Which Geidea account the credentials belong to. No default: a
    // deployment must say "test" or "production" itself, and one that says
    // nothing is not configured, so checkout refuses. The environment is
    // never inferred from the credentials.
    GEIDEA_ENV: z.enum(["test", "production"]).optional(),
    // Who may pay on a production Geidea account (lib/payments/live-mode).
    // Read leniently on purpose: missing, empty or any unrecognised value
    // means "off", and never fails a build or a request.
    //   off          nobody on a production account (the default)
    //   founder_only only signed-in FOUNDER_TEST_EMAILS, at most
    //                FOUNDER_TEST_MAX_SAR, marked as founder tests,
    //                and only while PRE_LAUNCH_MODE is on
    //   public       ordinary buyers on the production account, only when
    //                PRE_LAUNCH_MODE is off and LIVE_PUBLIC_ALLOWED is set
    LIVE_PAYMENTS_MODE: z.string().optional(),
    // Comma-separated emails allowed to make founder test payments.
    FOUNDER_TEST_EMAILS: z.string().optional(),

    // ── PayPal Orders v2 (second payment option) ──────────────────────
    // Server-side. The client id is public by PayPal's design (it is in the
    // JS SDK URL), but it is read here and handed to the checkout page by
    // the server, so it needs no NEXT_PUBLIC_ copy. The secret and webhook
    // id never leave the server. All optional: when any of the four below
    // is missing, PayPal is not configured, the button is not shown and
    // both PayPal routes refuse (lib/payments/paypal/config).
    PAYPAL_CLIENT_ID: z.string().min(1).optional(),
    PAYPAL_CLIENT_SECRET: z.string().min(1).optional(),
    PAYPAL_WEBHOOK_ID: z.string().min(1).optional(),
    // No default, like GEIDEA_ENV: a deployment must say which account.
    // "sandbox" is treated like a Geidea test account; "live" like a
    // production account, so the same LIVE_PAYMENTS_MODE gates apply.
    PAYPAL_ENV: z.enum(["sandbox", "live"]).optional(),
    // SAR per 1 USD, the one fixed rate PayPal charges are converted at.
    // Read leniently in lib/payments/paypal/config: missing means 3.75; a
    // value that is not a positive number with at most four decimals makes
    // PayPal unconfigured rather than failing a build.
    PAYPAL_SAR_PER_USD: z.string().optional(),

    // ── Stream (streampay.sa) hosted payment links ────────────────────
    // Server-side only; none of these may gain a NEXT_PUBLIC_ prefix. All
    // optional and all read leniently (lib/payments/stream/config,
    // lib/payments/provider): a missing or unrecognised value means "not
    // configured" or "not Stream", and never fails a build.
    //
    // Which provider takes card payments. Exactly "stream" makes Stream the
    // card provider (when it is configured, and never with a test key on the
    // production deployment). Anything else, or unset, keeps Geidea.
    PAYMENT_PROVIDER: z.string().optional(),
    // The API key pair from Stream's dashboard (Settings, API keys).
    STREAM_API_KEY: z.string().optional(),
    STREAM_API_SECRET: z.string().optional(),
    // "test" or "production": which kind of key the pair above is. Stream
    // has one address for both, so this is checked against Stream's own
    // answer before any payment link is made.
    STREAM_ENV: z.string().optional(),
    // The secret_key of the webhook pointed at /api/webhooks/stream.
    STREAM_WEBHOOK_SECRET: z.string().optional(),
  },

  /**
   * Client-side environment variables schema
   */
  client: {
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().startsWith("pk_").optional(),
    // Signup analytics. Optional. Missing, empty, or a value that is not a
    // pixel id / GA4 measurement id loads nothing: lib/analytics/config.ts
    // ignores it, so a bad value cannot inject a script or fail boot.
    NEXT_PUBLIC_META_PIXEL_ID: z.string().optional(),
    NEXT_PUBLIC_GA_MEASUREMENT_ID: z.string().optional(),
  },

  /**
   * Manual destructuring of process.env
   * Required because Next.js doesn't statically analyze process.env
   */
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    UPLOADTHING_TOKEN: process.env.UPLOADTHING_TOKEN,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    ADMIN_EMAILS: process.env.ADMIN_EMAILS,
    AI_LISTING_ASSISTANT_ENABLED: process.env.AI_LISTING_ASSISTANT_ENABLED,
    AI_LISTING_BETA_EMAILS: process.env.AI_LISTING_BETA_EMAILS,
    AI_PROVIDER: process.env.AI_PROVIDER,
    AI_MODEL: process.env.AI_MODEL,
    AI_API_KEY: process.env.AI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    NODE_ENV: process.env.NODE_ENV,
    PRE_LAUNCH_MODE: process.env.PRE_LAUNCH_MODE,
    GEIDEA_MERCHANT_PUBLIC_KEY: process.env.GEIDEA_MERCHANT_PUBLIC_KEY,
    GEIDEA_API_PASSWORD: process.env.GEIDEA_API_PASSWORD,
    GEIDEA_API_BASE_URL: process.env.GEIDEA_API_BASE_URL,
    GEIDEA_HPP_BASE_URL: process.env.GEIDEA_HPP_BASE_URL,
    GEIDEA_ENV: process.env.GEIDEA_ENV,
    LIVE_PAYMENTS_MODE: process.env.LIVE_PAYMENTS_MODE,
    FOUNDER_TEST_EMAILS: process.env.FOUNDER_TEST_EMAILS,
    PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
    PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    PAYPAL_ENV: process.env.PAYPAL_ENV,
    PAYPAL_SAR_PER_USD: process.env.PAYPAL_SAR_PER_USD,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    STREAM_API_KEY: process.env.STREAM_API_KEY,
    STREAM_API_SECRET: process.env.STREAM_API_SECRET,
    STREAM_ENV: process.env.STREAM_ENV,
    STREAM_WEBHOOK_SECRET: process.env.STREAM_WEBHOOK_SECRET,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID,
    NEXT_PUBLIC_GA_MEASUREMENT_ID: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  },

  /**
   * Skip validation in certain environments
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,

  /**
   * Treat empty strings as undefined
   */
  emptyStringAsUndefined: true,
});
