"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { trackPageView, trackSignUp } from "@/lib/analytics/track";

/**
 * Page views after the first load, and one signup conversion for a Google
 * account created in this sign-in.
 *
 * The layout snippets already send the first PageView (and GA4's config
 * page view) before hydration. A dashboard visit is not itself a signup:
 * new and returning Google users land on the same URL. The session carries
 * newSignup only for the account this callback just inserted, and this
 * component clears that marker after one browser event.
 */
export function AnalyticsEvents() {
  const pathname = usePathname();
  const skipFirstView = useRef(true);
  const { data: session, status, update } = useSession();
  const userId = session?.user?.id;
  const newSignup = session?.newSignup === true;
  const reported = useRef(false);

  useEffect(() => {
    if (skipFirstView.current) {
      skipFirstView.current = false;
      return;
    }
    trackPageView(pathname);
  }, [pathname]);

  useEffect(() => {
    if (status !== "authenticated" || !newSignup || !userId || reported.current) return;
    reported.current = true;
    trackSignUp("google", userId);
    void update({ clearSignup: true });
  }, [status, newSignup, userId, update]);

  return null;
}
