import { env } from "@/lib/env";

/**
 * Stream (streampay.sa) configuration, read once per call from lib/env.
 * Fails closed: when the key, the secret or STREAM_ENV is missing or
 * unreadable, Stream is simply not configured and every Stream route refuses.
 *
 * ONE HOST FOR TEST AND LIVE. Stream has no separate sandbox address: the
 * key decides which account a call reaches. So STREAM_ENV only says which
 * kind of key this deployment was given, and that statement is checked
 * against Stream's own answer (`GET /me`, `organization.sandbox`) before any
 * payment link is created (lib/payments/stream/client, verifyStreamMode). A
 * deployment that says "test" while holding a live key starts nothing.
 *
 * "test" is treated like a Geidea test account and "production" like a
 * production Geidea account: the same LIVE_PAYMENTS_MODE gates and the same
 * production-deployment check apply (lib/payments/live-mode).
 */

export type StreamEnv = "test" | "production";

export interface StreamConfig {
  apiKey: string;
  apiSecret: string;
  env: StreamEnv;
  /** The webhook's secret_key. Null until a webhook exists; the webhook route then refuses. */
  webhookSecret: string | null;
}

/** The only address Stream's API is called on. Never configurable: a key must not be sent anywhere else. */
export const STREAM_API_BASE = "https://stream-app-service.streampay.sa/api/v2";

/** Exactly "test" or "production" (spaces and case ignored); anything else is null. */
export function parseStreamEnv(raw: unknown): StreamEnv | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return value === "test" || value === "production" ? value : null;
}

function nonEmpty(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return value.length > 0 ? value : null;
}

export function streamConfig(): StreamConfig | null {
  const apiKey = nonEmpty(env.STREAM_API_KEY);
  const apiSecret = nonEmpty(env.STREAM_API_SECRET);
  const mode = parseStreamEnv(env.STREAM_ENV);
  if (apiKey === null || apiSecret === null || mode === null) return null;
  return { apiKey, apiSecret, env: mode, webhookSecret: nonEmpty(env.STREAM_WEBHOOK_SECRET) };
}

export function isStreamConfigured(): boolean {
  return streamConfig() !== null;
}

/** Which account kind this is, in lib/payments/live-mode's terms. */
export function streamAccount(mode: StreamEnv): "test" | "production" {
  return mode === "production" ? "production" : "test";
}

/** The PaymentSession/Order environment column for this Stream account. */
export function streamEnvironment(mode: StreamEnv): "TEST" | "PRODUCTION" {
  return mode === "production" ? "PRODUCTION" : "TEST";
}
