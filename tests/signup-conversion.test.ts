/**
 * Signup conversion tracking.
 *
 * The pixel and GA4 load only for a real id. Email registration counts when
 * verification succeeds. Google counts only when this sign-in created the
 * account. The auth callbacks themselves are exercised in
 * auth-email-verification.test.ts.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  gaScriptSrc,
  gaSnippet,
  metaPixelNoscriptSrc,
  metaPixelSnippet,
  signupAnalyticsEnabled,
  validGaMeasurementId,
  validMetaPixelId,
} from "../lib/analytics/config.ts";
import { applySignupClaim } from "../lib/analytics/signup-claim.ts";
import { trackPageView, trackSignUp } from "../lib/analytics/track.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("analytics ids", () => {
  test("only a digit pixel id and a G- measurement id are accepted", () => {
    assert.equal(validMetaPixelId(undefined), null);
    assert.equal(validMetaPixelId(""), null);
    assert.equal(validMetaPixelId("1234"), null);
    assert.equal(validMetaPixelId("12345"), "12345");
    assert.equal(validMetaPixelId("12345</script>"), null);
    assert.equal(validMetaPixelId("12345';alert(1)//"), null);
    assert.equal(validGaMeasurementId("G-AB12"), "G-AB12");
    assert.equal(validGaMeasurementId("g-ab12"), null);
    assert.equal(validGaMeasurementId("G-AB12';alert(1)"), null);
    assert.equal(validGaMeasurementId("UA-123456"), null);

    assert.equal(signupAnalyticsEnabled({}), false);
    assert.equal(signupAnalyticsEnabled({ NEXT_PUBLIC_META_PIXEL_ID: "not-an-id" }), false);
    assert.equal(signupAnalyticsEnabled({ NEXT_PUBLIC_META_PIXEL_ID: "1234567890" }), true);
    assert.equal(signupAnalyticsEnabled({ NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-ABC123" }), true);
  });

  test("snippets contain the id and the standard events, and nothing else can be injected", () => {
    const pixel = metaPixelSnippet("1234567890");
    assert.ok(pixel);
    assert.match(pixel, /fbq\('init','1234567890'\)/);
    assert.match(pixel, /fbq\('track','PageView'\)/);
    assert.match(pixel, /connect\.facebook\.net\/en_US\/fbevents\.js/);
    assert.equal(pixel.includes("<"), false);
    assert.equal(metaPixelSnippet("12345';alert(1)"), null);
    assert.equal(
      metaPixelNoscriptSrc("1234567890"),
      "https://www.facebook.com/tr?id=1234567890&ev=PageView&noscript=1",
    );
    assert.equal(metaPixelNoscriptSrc("nope"), null);

    const ga = gaSnippet("G-ABC12345");
    assert.ok(ga);
    assert.match(ga, /gtag\('config','G-ABC12345'\)/);
    assert.match(ga, /window\.gtag=gtag/);
    assert.equal(ga.includes("<"), false);
    assert.equal(gaSnippet("G-ABC12345';alert(1)"), null);
    assert.equal(gaScriptSrc("G-ABC12345"), "https://www.googletagmanager.com/gtag/js?id=G-ABC12345");
    assert.equal(gaScriptSrc("nope"), null);
  });
});

describe("the signup claim", () => {
  test("is set only from a new user and cleared only by an explicit update", () => {
    const token: { id: string; newSignup?: boolean } = { id: "user_1" };
    applySignupClaim(token, { isNewSignup: true }, "signIn", undefined);
    assert.equal(token.newSignup, true);
    assert.equal(token.id, "user_1");

    applySignupClaim(token, undefined, "update", { clearSignup: "true" });
    assert.equal(token.newSignup, true, "a string does not clear it");
    applySignupClaim(token, undefined, "signIn", { clearSignup: true });
    assert.equal(token.newSignup, true, "sign-in cannot clear it");
    applySignupClaim(token, undefined, "update", { newSignup: true });
    assert.equal(token.newSignup, true, "the client cannot refresh the mark by setting it");

    applySignupClaim(token, undefined, "update", { clearSignup: true });
    assert.equal("newSignup" in token, false);
    assert.equal(token.id, "user_1");

    const plain: { newSignup?: boolean } = {};
    applySignupClaim(plain, {}, "signIn", undefined);
    applySignupClaim(plain, undefined, undefined, undefined);
    assert.equal(plain.newSignup, undefined);
  });
});

describe("browser events", () => {
  test("no-op without a browser, and each signup key is sent once", () => {
    const previous = (globalThis as { window?: unknown }).window;
    delete (globalThis as { window?: unknown }).window;
    assert.doesNotThrow(() => trackSignUp("email", "no-window"));
    assert.doesNotThrow(() => trackPageView("/"));

    const calls: unknown[][] = [];
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      fbq: (...args: unknown[]) => calls.push(["fbq", ...args]),
      gtag: (...args: unknown[]) => calls.push(["gtag", ...args]),
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    };

    try {
      trackSignUp("email", "token-a");
      trackSignUp("email", "token-a");
      trackSignUp("google", "user_1");
      trackPageView("/dashboard");

      const registrations = calls.filter((call) => call[0] === "fbq" && call[1] === "track" && call[2] === "CompleteRegistration");
      const signups = calls.filter((call) => call[0] === "gtag" && call[1] === "event" && call[2] === "sign_up");
      assert.equal(registrations.length, 2);
      assert.deepEqual(registrations.map((call) => (call[3] as { method: string }).method), ["email", "google"]);
      assert.equal(signups.length, 2);
      assert.equal(calls.filter((call) => call[2] === "page_view" || call[2] === "PageView").length, 2);
      assert.equal(store.size, 2, "the raw token is not stored");
      for (const key of store.keys()) {
        assert.equal(key.includes("token-a"), false);
        assert.equal(key.includes("user_1"), false);
      }
    } finally {
      if (previous === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = previous;
    }
  });
});

describe("wiring", () => {
  test("the layout renders analytics only through the id checks", () => {
    const layout = read("app/layout.tsx");
    assert.match(layout, /validMetaPixelId\(env\.NEXT_PUBLIC_META_PIXEL_ID\)/);
    assert.match(layout, /validGaMeasurementId\(env\.NEXT_PUBLIC_GA_MEASUREMENT_ID\)/);
    assert.match(layout, /\{analyticsOn \? <AnalyticsEvents \/> : null\}/);
    assert.equal(layout.includes("connect.facebook.net"), false);
    assert.equal(layout.includes("googletagmanager.com"), false);
    const themeAt = layout.indexOf("themeInitScript");
    const bodyAt = layout.indexOf("<body");
    assert.ok(themeAt !== -1 && themeAt < bodyAt);
  });

  test("email verification counts, and the signup form and login do not", () => {
    const verify = read("app/verify-email/page.tsx");
    const verifiedAt = verify.indexOf('data?.status === "verified"');
    const trackAt = verify.indexOf('trackSignUp("email"');
    const shownAt = verify.indexOf("setVerified(true)");
    assert.ok(verifiedAt !== -1 && verifiedAt < trackAt && trackAt < shownAt);
    assert.equal((verify.match(/trackSignUp\("email"/g) ?? []).length, 1);

    for (const file of ["app/login/page.tsx", "app/api/signup/route.ts", "components/auth/SignupForm.tsx"]) {
      const src = read(file);
      assert.equal(src.includes("trackSignUp"), false, file);
      assert.equal(src.includes("CompleteRegistration"), false, file);
    }
  });

  test("Google marks a signup only in the branch that inserts the account", () => {
    const src = read("app/api/auth/authOptions.ts");
    const createAt = src.indexOf("prisma.user.create");
    const flagAt = src.indexOf("isNewSignup = true");
    const elseAt = src.indexOf("} else if (!dbUser.emailVerified)");
    assert.ok(createAt !== -1 && createAt < flagAt && flagAt < elseAt);
    assert.equal(src.split("isNewSignup = true").length - 1, 1);
    assert.match(src, /if \(signupAnalyticsEnabled\(\)\)/);
    assert.match(src, /applySignupClaim\(token, user as \{ isNewSignup\?: boolean \} \| undefined, trigger, session\)/);
    assert.match(src, /session\.newSignup = true/);
  });

  test("the env schema and example list both ids as optional and empty", () => {
    const env = read("lib/env.ts");
    assert.match(env, /NEXT_PUBLIC_META_PIXEL_ID: z\.string\(\)\.optional\(\)/);
    assert.match(env, /NEXT_PUBLIC_GA_MEASUREMENT_ID: z\.string\(\)\.optional\(\)/);
    assert.match(env, /NEXT_PUBLIC_META_PIXEL_ID: process\.env\.NEXT_PUBLIC_META_PIXEL_ID/);
    assert.match(env, /NEXT_PUBLIC_GA_MEASUREMENT_ID: process\.env\.NEXT_PUBLIC_GA_MEASUREMENT_ID/);
    const example = read(".env.example");
    assert.match(example, /^NEXT_PUBLIC_META_PIXEL_ID=$/m);
    assert.match(example, /^NEXT_PUBLIC_GA_MEASUREMENT_ID=$/m);
  });
});
