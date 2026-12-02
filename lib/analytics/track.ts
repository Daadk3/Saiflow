/**
 * Browser events for the snippets in the root layout.
 *
 * Safe to call when analytics is off: fbq and gtag are simply absent.
 * A registration is recorded at most once per dedupe key in this tab.
 * Nothing here sends an email address or a user id to Meta or Google.
 */

export type SignupMethod = "email" | "google";

interface AnalyticsWindow {
  fbq?: (...args: unknown[]) => void;
  gtag?: (...args: unknown[]) => void;
  sessionStorage?: Storage;
}

const fired = new Set<string>();

function browser(): AnalyticsWindow | null {
  if (typeof window === "undefined") return null;
  return window as AnalyticsWindow;
}

/** Session key for a dedupe id. Not a secret; it only avoids a second send. */
function storageKey(method: SignupMethod, dedupeKey: string): string {
  let hash = 2166136261;
  const input = `${method}\0${dedupeKey}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sf_signup:${method}:${(hash >>> 0).toString(16)}`;
}

export function trackPageView(path: string): void {
  const win = browser();
  if (!win) return;
  try {
    win.fbq?.("track", "PageView");
  } catch {
    // A blocked pixel must not break navigation.
  }
  try {
    win.gtag?.("event", "page_view", { page_path: path });
  } catch {
    // Same for GA.
  }
}

/**
 * Meta CompleteRegistration and, when GA4 is loaded, GA4 sign_up.
 * `dedupeKey` stays in this browser: the verification token, or the user id
 * for Google. It is hashed before it touches sessionStorage.
 */
export function trackSignUp(method: SignupMethod, dedupeKey: string): void {
  const win = browser();
  if (!win || !dedupeKey) return;
  const memoryKey = `${method}:${dedupeKey}`;
  if (fired.has(memoryKey)) return;
  try {
    const key = storageKey(method, dedupeKey);
    if (win.sessionStorage?.getItem(key) === "1") {
      fired.add(memoryKey);
      return;
    }
    win.sessionStorage?.setItem(key, "1");
  } catch {
    // Private mode can throw. The in-memory set still covers this document.
  }
  fired.add(memoryKey);
  try {
    win.fbq?.("track", "CompleteRegistration", { method });
  } catch {
    // Reporting a signup must not block the verification screen.
  }
  try {
    win.gtag?.("event", "sign_up", { method });
  } catch {
    // Same for GA.
  }
}
