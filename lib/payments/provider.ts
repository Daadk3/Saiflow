import { env } from "@/lib/env";
import { streamConfig, type StreamEnv } from "@/lib/payments/stream/config";

/**
 * Which provider takes card payments on this deployment. One at a time.
 *
 * Stream is the card provider only when ALL of these hold:
 *   - PAYMENT_PROVIDER is exactly "stream" (spaces and case ignored),
 *   - Stream is configured (key, secret and STREAM_ENV; lib/payments/stream/config),
 *   - the key is not a TEST key on the production deployment.
 * Otherwise the card provider is Geidea, exactly as before this switch
 * existed. Nothing is inferred from which credentials happen to be present.
 *
 * WHY A TEST KEY NEVER RUNS ON PRODUCTION. A test payment costs nothing, and
 * a verified test payment still makes an Order and opens the file. On the
 * public site that would hand out products for free. So while the Stream key
 * is a test key, the production deployment keeps using Geidea even if
 * PAYMENT_PROVIDER says "stream"; Previews and local runs use Stream. Going
 * live is a deliberate change of the key and STREAM_ENV together.
 *
 * Geidea's code is not removed and not changed. While Stream is the card
 * provider the Geidea checkout route starts nothing new; its callback route
 * still honours a payment that was already on its way.
 */

export type CardProvider = "stream" | "geidea";

export interface CardProviderInput {
  /** PAYMENT_PROVIDER, as read from the environment. */
  requested: unknown;
  /** STREAM_ENV when Stream is configured, otherwise null. */
  streamEnv: StreamEnv | null;
  /** Vercel's own VERCEL_ENV ("production", "preview", "development", or unset locally). */
  vercelEnv: string | undefined;
}

export function resolveCardProvider(input: CardProviderInput): CardProvider {
  if (typeof input.requested !== "string" || input.requested.trim().toLowerCase() !== "stream") return "geidea";
  if (input.streamEnv === null) return "geidea";
  if (input.streamEnv === "test" && input.vercelEnv === "production") return "geidea";
  return "stream";
}

export function cardProvider(): CardProvider {
  const config = streamConfig();
  return resolveCardProvider({
    requested: env.PAYMENT_PROVIDER,
    streamEnv: config === null ? null : config.env,
    vercelEnv: process.env.VERCEL_ENV,
  });
}
