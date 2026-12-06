/**
 * The Customer Service launch mail is dormant until a specific product is
 * approved. These tests never call Resend.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CUSTOMER_SERVICE_KIT_PRODUCT_SLUG,
  customerServiceLaunchMessage,
  kitDownloadUrl,
  signKitDownloadToken,
  verifyKitDownloadToken,
} from "@/lib/agents/kit-launch";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "test-secret-not-a-real-key";

describe("kit download tokens", () => {
  test("a token verifies for the same address and fails when altered", () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const token = signKitDownloadToken({ email: "  Person@Example.com ", expiresAt }, SECRET);
    assert.deepEqual(verifyKitDownloadToken(token, SECRET), { ok: true, email: "person@example.com" });
    assert.equal(verifyKitDownloadToken(`${token}x`, SECRET).ok, false);
    assert.equal(verifyKitDownloadToken(token, "other-secret").ok, false);
    assert.equal(verifyKitDownloadToken(token, undefined).ok, false);
  });

  test("an expired token is rejected only after the signature matches", () => {
    const token = signKitDownloadToken({ email: "a@example.com", expiresAt: new Date(Date.now() - 1000) }, SECRET);
    assert.deepEqual(verifyKitDownloadToken(token, SECRET), { ok: false, reason: "expired" });
    assert.equal(verifyKitDownloadToken("nope", SECRET).ok, false);
  });

  test("the launch message is one address, bilingual, and does not invent a price", () => {
    const url = kitDownloadUrl("token");
    const message = customerServiceLaunchMessage({ to: "a@example.com", downloadUrl: url });
    assert.deepEqual(message.to, ["a@example.com"]);
    assert.match(message.heading.ar, /موظف خدمة العملاء/);
    assert.match(message.heading.en, /Customer Service/);
    assert.equal(message.link?.url, url);
    assert.equal(/SAR|ريال|خصم|discount|price/i.test(JSON.stringify(message)), false);
    assert.match(url, /\/api\/agent-kits\/customer-service\/download\?t=/);
  });
});

describe("the approval hook cannot mail on its own", () => {
  const route = readFileSync(resolve(ROOT, "app/api/admin/moderation/[productId]/route.ts"), "utf8");

  test("the launch call sits after the seller notice, and only on approval", () => {
    const seller = route.indexOf("notifyProductModerated(");
    const launch = route.indexOf("notifyCustomerServiceKitLaunch(");
    assert.ok(seller > 0 && launch > seller);
    assert.match(route, /if \(action === "APPROVED"\) \{\s*const previousStatus = product\.moderationStatus;/);
    assert.match(route, new RegExp(CUSTOMER_SERVICE_KIT_PRODUCT_SLUG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "|" + "notifyCustomerServiceKitLaunch"));
  });

  test("the download route does not send mail", () => {
    const download = readFileSync(resolve(ROOT, "app/api/agent-kits/[slug]/download/route.ts"), "utf8");
    assert.equal(download.includes("emails.send"), false);
    assert.equal(download.includes("sendNotification"), false);
    assert.match(download, /verifyKitDownloadToken\(/);
    assert.match(download, /isDeliverableSafe\(/);
  });
});
