/**
 * Payment gateway documents are scanned the same way product files are:
 * same worker, same claim, same storage read, same provider, same verdicts.
 *
 * Two differences, both stricter:
 * - a document is scanned only once its owner saved it to the form of the
 *   SAME store (PaymentDocumentFile), never because of a product;
 * - the bytes must be a PDF, JPEG or PNG. Any other format, even a clean
 *   one, is UNSAFE before the provider is called.
 */
import { test, describe, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const bytesOf = (head: number[]) => {
  const bytes = new Uint8Array(32);
  bytes.set(head);
  return bytes;
};
const PDF = bytesOf([0x25, 0x50, 0x44, 0x46]);
const PNG = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZIP = bytesOf([0x50, 0x4b, 0x03, 0x04]);
const GIF = bytesOf([...Buffer.from("GIF89a")]);

const clean = (format: string) => ({
  clean: true,
  verifiedFileFormat: format,
  containsExecutable: false,
  containsInvalidFile: false,
  containsScript: false,
  containsPasswordProtectedFile: false,
  containsRestrictedFileFormat: false,
  containsMacros: false,
  containsXmlExternalEntities: false,
  containsInsecureDeserialization: false,
  containsHtml: false,
  containsUnsafeArchive: false,
  containsOleEmbeddedObject: false,
  virusNames: [] as string[],
});

const db = {
  bytes: PDF,
  formRows: [] as Array<{ fileKey: string; shopId: string }>,
  events: [] as string[],
  verdict: null as null | { scanStatus: string; scanReason: string | null; contentFacts?: unknown },
};

function asset() {
  return {
    key: "doc_key_0001",
    shopId: "shop_a",
    route: "PAYMENT_DOCUMENT",
    name: "id.pdf",
    scanStatus: "PENDING_SCAN",
    scanAttempts: 0,
    scanAt: null,
    scanClaimToken: null,
    scanClaimedAt: null,
  };
}

let scanFileAsset: (
  key: string,
  opts?: { provider?: { id: string; isConfigured: () => boolean; scan: () => Promise<unknown> } }
) => Promise<{ key: string; outcome: string; reason?: string }>;

before(async () => {
  mock.module("@/lib/prisma", {
    namedExports: {
      prisma: {
        product: {
          fields: { fileKey: { _toFieldRef: "Product.fileKey" } },
          findFirst: async () => {
            db.events.push("product-lookup");
            return null;
          },
          findMany: async () => [],
          updateMany: async () => ({ count: 0 }),
        },
        productDeliverable: {
          fields: { fileKey: { _toFieldRef: "ProductDeliverable.fileKey" } },
          findFirst: async () => {
            db.events.push("product-lookup");
            return null;
          },
          updateMany: async () => ({ count: 0 }),
        },
        paymentDocumentFile: {
          findFirst: async (args: { where: { fileKey: string; shopId: string } }) => {
            const row = db.formRows.find((r) => r.fileKey === args.where.fileKey && r.shopId === args.where.shopId);
            return row ? { id: "pdf_1" } : null;
          },
        },
        fileAsset: {
          findUnique: async () => asset(),
          updateMany: async (args: { where: { route?: { in: string[] } }; data: { scanClaimToken?: string } }) => {
            if (args.data.scanClaimToken) {
              db.events.push("claim");
              assert.deepEqual(args.where.route, { in: ["PRODUCT_FILE", "PAYMENT_DOCUMENT"] });
            }
            return { count: 1 };
          },
        },
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            fileAsset: {
              updateMany: async (args: { data: { scanStatus: string; scanReason: string | null; contentFacts?: unknown } }) => {
                db.verdict = args.data;
                return { count: 1 };
              },
            },
            product: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
            productDeliverable: { updateMany: async () => ({ count: 0 }) },
            moderationEvent: { createMany: async () => ({ count: 0 }) },
          }),
      },
    },
  });
  mock.module("@/lib/storage/provider", {
    namedExports: {
      MAX_SCANNABLE_BYTES: 128 * 1024 * 1024,
      readPrivateObject: async () => {
        db.events.push("read");
        return { ok: true, bytes: db.bytes };
      },
    },
  });
  const realPolicy = await import("../lib/scan/policy.ts");
  mock.module(pathToFileURL(resolve(ROOT, "lib/scan/policy.ts")).href, {
    namedExports: { ...realPolicy, structuralVerdict: () => ({ outcome: "ALLOW" }) },
  });
  scanFileAsset = (await import("../lib/scan/run.ts")).scanFileAsset as typeof scanFileAsset;
});

const provider = (format: string) => ({
  id: "test",
  isConfigured: () => true,
  scan: async () => {
    db.events.push("provider");
    return { ok: true, findings: clean(format) };
  },
});

beforeEach(() => {
  db.bytes = PDF;
  db.formRows = [{ fileKey: "doc_key_0001", shopId: "shop_a" }];
  db.events = [];
  db.verdict = null;
});

describe("payment documents go through the same scan", () => {
  test("a saved PDF is claimed, read, sent to the provider and settles SAFE", async () => {
    const report = await scanFileAsset("doc_key_0001", { provider: provider(".pdf") });
    assert.equal(report.outcome, "SAFE");
    assert.deepEqual(db.events, ["claim", "read", "provider"]);
    assert.equal(db.verdict?.scanStatus, "SAFE");
    assert.equal(db.verdict?.contentFacts, undefined, "no facts are read out of an owner's papers");
  });

  test("a saved PNG settles SAFE too", async () => {
    db.bytes = PNG;
    const report = await scanFileAsset("doc_key_0001", { provider: provider(".png") });
    assert.equal(report.outcome, "SAFE");
  });

  test("a ZIP or a GIF is UNSAFE before the provider is called, even when clean", async () => {
    for (const bytes of [ZIP, GIF]) {
      db.bytes = bytes;
      db.events = [];
      const report = await scanFileAsset("doc_key_0001", { provider: provider(".zip") });
      assert.deepEqual({ outcome: report.outcome, reason: report.reason }, { outcome: "UNSAFE", reason: "format_not_allowed" });
      assert.ok(!db.events.includes("provider"));
    }
  });

  test("an upload no form names, or that another store's form names, is never claimed or scanned", async () => {
    for (const rows of [[], [{ fileKey: "doc_key_0001", shopId: "shop_b" }]]) {
      db.formRows = rows;
      db.events = [];
      const report = await scanFileAsset("doc_key_0001", { provider: provider(".pdf") });
      assert.equal(report.outcome, "SKIPPED_NOT_ATTACHED");
      assert.deepEqual(db.events, [], "no claim, no read, no provider call");
    }
  });

  test("a document never looks for a product", async () => {
    await scanFileAsset("doc_key_0001", { provider: provider(".pdf") });
    assert.ok(!db.events.includes("product-lookup"));
  });
});
