// types/next-auth.d.ts
import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      /** Cosmetic only — server re-checks isAdminEmail on every admin route. */
      isAdmin?: boolean;
      /**
       * Whether the AI Listing Assistant should be offered to this user.
       * Presentation only: /api/ai/listing re-evaluates the same flag on every
       * request, so a tampered client session buys nothing but a button that
       * returns FEATURE_DISABLED.
       */
      aiAssistantEnabled?: boolean;
    } & DefaultSession["user"];
    /**
     * True only on the session issued when a Google account is created, and
     * only while signup analytics is configured. The browser fires one
     * conversion and then clears it. Not an authorization signal.
     */
    newSignup?: boolean;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    /** Fingerprint of the password hash at sign-in; see lib/auth/session-guard. */
    cv?: string;
    /** See Session.newSignup. Cleared by the browser after one event. */
    newSignup?: boolean;
  }
}