/**
 * Payment gateway documents ("مستندات بوابة الدفع").
 *
 * What must hold:
 * - Only the signed-in OWNER of a store opens its page and its data. Another
 *   store's seller, a non-owner member and the founder admin get nothing from
 *   the owner page or routes; a signed-out visitor is sent to sign in.
 * - Answering "no Saudi documents" saves the answer and asks for no file.
 * - "Yes" needs every required document, and every upload key must be this
 *   owner's PAYMENT_DOCUMENT upload for this store. Nothing else is accepted.
 * - A document opens only for its owner or the founder admin, only once its
 *   scan passed, through a one-minute link, and every open is logged.
 * - One store never sees another store's documents.
 * - Logs carry ids only; copy names no payment company, fee amount or time.
 */
import { test, describe, mock, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

// lib/payment-documents imports the Prisma client, so it is loaded only
// after the database is mocked (see `before`).

const ROOT = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

/* ------------------------------------------------------------------ */
/* In-memory database                                                  */
/* ------------------------------------------------------------------ */

type Member = { userId: string; email: string; role: "OWNER" | "MEMBER" };
type Shop = { id: string; slug: string; name: string; members: Member[] };
type Asset = { key: string; shopId: string; route: string; uploadedById: string; name: string; scanStatus: string };
type Application = {
  id: string;
  shopId: string;
  hasSaudiDocuments: boolean;
  status: "NO_SAUDI_DOCUMENTS" | "SUBMITTED";
  websiteOrSocial: string | null;
  nationalAddress: string | null;
  updatedById: string;
  submittedAt: Date | null;
  updatedAt: Date;
};
type DocFile = { id: string; applicationId: string; shopId: string; kind: string; fileKey: string; updatedAt: Date };
type LogRow = { shopId: string; fileId: string; kind: string; actorRole: string; actorEmail: string };

const db = {
  shops: [] as Shop[],
  assets: [] as Asset[],
  applications: [] as Application[],
  files: [] as DocFile[],
  log: [] as LogRow[],
};
const state = {
  session: null as null | { user: { email: string } },
  scheduled: [] as string[],
  signed: [] as Array<{ key: string; ttl: number | undefined }>,
};
const logged: unknown[][] = [];
let seq = 0;

function inList(value: string, cond: unknown): boolean {
  if (cond === undefined) return true;
  if (cond && typeof cond === "object" && "in" in (cond as object)) return (cond as { in: string[] }).in.includes(value);
  return value === cond;
}

const prisma = {
  shop: {
    findUnique: async ({ where }: { where: { slug: string } }) => {
      const shop = db.shops.find((s) => s.slug === where.slug);
      if (!shop) return null;
      return {
        id: shop.id,
        name: shop.name,
        shopUsers: shop.members.map((m) => ({ role: m.role, userId: m.userId, user: { email: m.email } })),
      };
    },
  },
  paymentDocumentApplication: {
    findUnique: async ({ where }: { where: { shopId: string } }) =>
      db.applications.find((a) => a.shopId === where.shopId) ?? null,
    upsert: async ({ where, create, update }: { where: { shopId: string }; create: Partial<Application>; update: Partial<Application> }) => {
      const existing = db.applications.find((a) => a.shopId === where.shopId);
      if (existing) {
        Object.assign(existing, update, { updatedAt: new Date() });
        return existing;
      }
      const row = {
        id: `app_${++seq}`,
        websiteOrSocial: null,
        nationalAddress: null,
        submittedAt: null,
        ...create,
        updatedAt: new Date(),
      } as Application;
      db.applications.push(row);
      return row;
    },
  },
  paymentDocumentFile: {
    findMany: async ({ where }: { where: { applicationId?: string; shopId?: string; fileKey?: { in: string[] } } }) =>
      db.files.filter(
        (f) =>
          (where.applicationId === undefined || f.applicationId === where.applicationId) &&
          (where.shopId === undefined || f.shopId === where.shopId) &&
          inList(f.fileKey, where.fileKey)
      ),
    findFirst: async ({ where }: { where: { id: string; shopId?: string } }) =>
      db.files.find((f) => f.id === where.id && (where.shopId === undefined || f.shopId === where.shopId)) ?? null,
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { applicationId_kind: { applicationId: string; kind: string } };
      create: Omit<DocFile, "id" | "updatedAt">;
      update: { fileKey: string };
    }) => {
      const { applicationId, kind } = where.applicationId_kind;
      const existing = db.files.find((f) => f.applicationId === applicationId && f.kind === kind);
      if (existing) {
        Object.assign(existing, update, { updatedAt: new Date() });
        return existing;
      }
      const row = { id: `pdf_${++seq}`, ...create, updatedAt: new Date() };
      db.files.push(row);
      return row;
    },
  },
  fileAsset: {
    findMany: async ({ where }: { where: { key: { in: string[] }; shopId?: string; route?: string; scanStatus?: string } }) =>
      db.assets.filter(
        (a) =>
          inList(a.key, where.key) &&
          (where.shopId === undefined || a.shopId === where.shopId) &&
          (where.route === undefined || a.route === where.route) &&
          (where.scanStatus === undefined || a.scanStatus === where.scanStatus)
      ),
    findUnique: async ({ where }: { where: { key: string } }) => db.assets.find((a) => a.key === where.key) ?? null,
  },
  paymentDocumentAccessLog: {
    create: async ({ data }: { data: LogRow }) => {
      db.log.push(data);
      return data;
    },
  },
  $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
};

type Routes = {
  owner: typeof import("../app/api/shops/[slug]/payment-documents/route.ts");
  ownerFile: typeof import("../app/api/shops/[slug]/payment-documents/files/[fileId]/route.ts");
  adminFile: typeof import("../app/api/admin/payment-documents/files/[fileId]/route.ts");
  lib: typeof import("../lib/payment-documents.ts");
};
let R: Routes;

before(async () => {
  process.env.ADMIN_EMAILS = "founder@example.test";
  mock.module("next-auth", { namedExports: { getServerSession: async () => state.session } });
  mock.module(pathToFileURL(resolve(ROOT, "app/api/auth/authOptions.ts")).href, { namedExports: { authOptions: {} } });
  mock.module("@/lib/prisma", { namedExports: { prisma } });
  mock.module("@/lib/scan/schedule", {
    namedExports: {
      scheduleScan: (key: string) => {
        state.scheduled.push(key);
        return true;
      },
    },
  });
  mock.module("@/lib/storage/provider", {
    namedExports: {
      createDeliveryUrl: async (key: string, opts: { ttlSeconds?: number } = {}) => {
        state.signed.push({ key, ttl: opts.ttlSeconds });
        return { ok: true, url: `https://signed.example.test/${key}?sig=x`, expiresAt: new Date() };
      },
    },
  });
  R = {
    owner: await import("../app/api/shops/[slug]/payment-documents/route.ts"),
    ownerFile: await import("../app/api/shops/[slug]/payment-documents/files/[fileId]/route.ts"),
    adminFile: await import("../app/api/admin/payment-documents/files/[fileId]/route.ts"),
    lib: await import("../lib/payment-documents.ts"),
  };
  for (const level of ["log", "info", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => {
      logged.push(args);
    };
  }
});

let ip = 0;
function request(method: string, url: string, body?: unknown): Request {
  ip++;
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", "x-forwarded-for": `10.9.${Math.floor(ip / 250)}.${ip % 250}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const BASE = "https://saiflow.test/api/shops";
const slugParams = (slug: string) => ({ params: Promise.resolve({ slug }) });
const fileParams = (slug: string, fileId: string) => ({ params: Promise.resolve({ slug, fileId }) });
const signIn = (email: string | null) => {
  state.session = email ? { user: { email } } : null;
};

const OWNER_A = "owner-a@example.test";
const OWNER_B = "owner-b@example.test";
const MEMBER_A = "member-a@example.test";
const ADMIN = "founder@example.test";

function asset(key: string, shopId: string, uploadedById: string, extra: Partial<Asset> = {}): Asset {
  return { key, shopId, route: "PAYMENT_DOCUMENT", uploadedById, name: "scan.pdf", scanStatus: "PENDING_SCAN", ...extra };
}

beforeEach(() => {
  db.shops = [
    {
      id: "shop_a",
      slug: "store-a",
      name: "Store A",
      members: [
        { userId: "u_owner_a", email: "Owner-A@example.test", role: "OWNER" },
        { userId: "u_member_a", email: MEMBER_A, role: "MEMBER" },
      ],
    },
    { id: "shop_b", slug: "store-b", name: "Store B", members: [{ userId: "u_owner_b", email: OWNER_B, role: "OWNER" }] },
  ];
  db.assets = [
    asset("keyA_id_000001", "shop_a", "u_owner_a"),
    asset("keyA_cr_000002", "shop_a", "u_owner_a"),
    asset("keyA_iban_0003", "shop_a", "u_owner_a"),
    asset("keyA_vat_00004", "shop_a", "u_owner_a"),
    asset("keyA_addr_0005", "shop_a", "u_owner_a"),
    asset("keyB_id_000001", "shop_b", "u_owner_b"),
    asset("keyA_member_06", "shop_a", "u_member_a"),
    asset("keyA_product_7", "shop_a", "u_owner_a", { route: "PRODUCT_FILE" }),
  ];
  db.applications = [];
  db.files = [];
  db.log = [];
  state.session = null;
  state.scheduled = [];
  state.signed = [];
  logged.length = 0;
});

const FULL = {
  hasSaudiDocuments: true,
  websiteOrSocial: "https://instagram.com/store_a",
  nationalAddress: "RRRD2929, 1234 King Fahd Rd, Riyadh 12345",
  files: {
    OWNER_NATIONAL_ID: "keyA_id_000001",
    BUSINESS_REGISTRATION: "keyA_cr_000002",
    IBAN_CERTIFICATE: "keyA_iban_0003",
    ADDRESS_PROOF: "keyA_addr_0005",
  },
};

/* ------------------------------------------------------------------ */
/* Who can open the page                                               */
/* ------------------------------------------------------------------ */

describe("who can open the payment documents page", () => {
  test("the owner can open their own page", async () => {
    // The page's own server-side check.
    assert.deepEqual(await R.lib.paymentDocumentsOwnerAccess("store-a", "owner-a@example.test"), {
      ok: true,
      shopId: "shop_a",
      shopName: "Store A",
      userId: "u_owner_a",
    });
    // And the data the page loads.
    signIn(OWNER_A);
    const res = await R.owner.GET(request("GET", `${BASE}/store-a/payment-documents`), slugParams("store-a"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.shopId, "shop_a");
    assert.equal(body.status, "NOT_STARTED");
    assert.deepEqual(body.files, []);
    assert.equal(res.headers.get("cache-control"), "no-store, must-revalidate");
  });

  test("another signed-in seller cannot open it (page 404, API 403)", async () => {
    assert.deepEqual(await R.lib.paymentDocumentsOwnerAccess("store-a", OWNER_B), { ok: false, status: 403 });
    signIn(OWNER_B);
    const res = await R.owner.GET(request("GET", `${BASE}/store-a/payment-documents`), slugParams("store-a"));
    assert.equal(res.status, 403);
    assert.ok(!(await res.text()).includes("shop_a"), "nothing about the store is returned");
    const put = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { hasSaudiDocuments: false }), slugParams("store-a"));
    assert.equal(put.status, 403);
    assert.equal(db.applications.length, 0);
  });

  test("a logged-out visitor cannot open it (page → login, API 401)", async () => {
    assert.deepEqual(await R.lib.paymentDocumentsOwnerAccess("store-a", null), { ok: false, status: 401 });
    signIn(null);
    const res = await R.owner.GET(request("GET", `${BASE}/store-a/payment-documents`), slugParams("store-a"));
    assert.equal(res.status, 401);
    const put = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { hasSaudiDocuments: false }), slugParams("store-a"));
    assert.equal(put.status, 401);
    assert.equal(db.applications.length, 0);
  });

  test("a member who is not the owner, and the founder admin, cannot open the owner page", async () => {
    for (const email of [MEMBER_A, ADMIN]) {
      assert.deepEqual(await R.lib.paymentDocumentsOwnerAccess("store-a", email), { ok: false, status: 403 }, email);
      signIn(email);
      const res = await R.owner.GET(request("GET", `${BASE}/store-a/payment-documents`), slugParams("store-a"));
      assert.equal(res.status, 403, email);
    }
    assert.deepEqual(await R.lib.paymentDocumentsOwnerAccess("no-such-store", OWNER_A), { ok: false, status: 404 });
  });

  test("the page decides on the server, before rendering: login when signed out, 404 for everyone else", () => {
    const page = read("app/dashboard/shop/[slug]/payment-documents/page.tsx");
    assert.ok(!page.includes('"use client"'), "a server component");
    assert.ok(page.includes("paymentDocumentsOwnerAccess(slug, session?.user?.email)"));
    const check = page.indexOf("if (!access.ok)");
    assert.ok(check > 0 && check < page.indexOf("<PaymentDocumentsForm"), "checked before the form renders");
    assert.ok(/if \(access\.status === 401\) redirect\("\/login"\);\s*notFound\(\);/.test(page));
    assert.ok(page.includes("index: false"), "never indexed");
    // The dashboard middleware also requires a session for /dashboard/*.
    assert.ok(read("middleware.ts").includes('matcher: ["/dashboard/:path*"'));
  });

  test("no public page links to it; only the store dashboard and the admin do", () => {
    const shopDashboard = read("app/dashboard/shop/[slug]/page.tsx");
    const payouts = shopDashboard.indexOf("/payouts`}");
    const docs = shopDashboard.indexOf("/payment-documents`}");
    assert.ok(payouts > 0 && docs > payouts, "the button sits right after المدفوعات");
    assert.ok(shopDashboard.includes('{t("paymentDocuments")}'));
    for (const file of ["app/page.tsx", "app/sitemap.ts", "app/robots.ts"]) {
      assert.ok(!read(file).includes("payment-documents"), file);
    }
  });
});

/* ------------------------------------------------------------------ */
/* The answer and the form                                             */
/* ------------------------------------------------------------------ */

describe("the question and the upload form", () => {
  test('a "no Saudi documents" answer is saved and does not require uploads', async () => {
    signIn(OWNER_A);
    const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { hasSaudiDocuments: false }), slugParams("store-a"));
    assert.equal(res.status, 200, await res.clone().text());
    const body = await res.json();
    assert.equal(body.status, "NO_SAUDI_DOCUMENTS");
    assert.equal(body.hasSaudiDocuments, false);
    assert.deepEqual(body.files, []);
    assert.equal(db.applications.length, 1);
    assert.deepEqual(
      { shopId: db.applications[0].shopId, status: db.applications[0].status, has: db.applications[0].hasSaudiDocuments },
      { shopId: "shop_a", status: "NO_SAUDI_DOCUMENTS", has: false }
    );
    assert.equal(db.files.length, 0, "no file was asked for");
    assert.deepEqual(state.scheduled, [], "nothing to scan");
  });

  test('"yes" without every required document is refused and nothing is saved', async () => {
    signIn(OWNER_A);
    for (const omit of R.lib.REQUIRED_PAYMENT_DOCUMENT_KINDS) {
      const files = { ...FULL.files } as Record<string, string>;
      delete files[omit];
      const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, files }), slugParams("store-a"));
      assert.equal(res.status, 400, omit);
      const body = await res.json();
      assert.equal(body.error, "missing_files");
      assert.deepEqual(body.missing, [omit]);
    }
    assert.equal(db.applications.length, 0);
    assert.equal(db.files.length, 0);
  });

  test("the VAT certificate is optional; a full submission is saved and every file is scheduled for scanning", async () => {
    signIn(OWNER_A);
    const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, FULL), slugParams("store-a"));
    assert.equal(res.status, 200, await res.clone().text());
    const body = await res.json();
    assert.equal(body.status, "SUBMITTED");
    assert.equal(body.files.length, 4);
    assert.ok(body.files.every((f: { scan: string }) => f.scan === "checking"));
    assert.ok(!JSON.stringify(body).includes("keyA_"), "upload keys never go back to the browser");
    assert.ok(!/signed\.example|ufs\.sh|utfs\.io/.test(JSON.stringify(body)), "no file URL");
    assert.deepEqual(state.signed, [], "nothing signed by saving");
    assert.deepEqual(state.scheduled.sort(), Object.values(FULL.files).sort());
    assert.ok(db.files.every((f) => f.shopId === "shop_a"));
    assert.equal(db.applications[0].nationalAddress, FULL.nationalAddress);
  });

  test("keys from another store, another person, another upload route, or unknown are refused", async () => {
    signIn(OWNER_A);
    for (const bad of ["keyB_id_000001", "keyA_member_06", "keyA_product_7", "keyA_unknown_9", "../../etc", 42]) {
      const files = { ...FULL.files, OWNER_NATIONAL_ID: bad };
      const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, files }), slugParams("store-a"));
      assert.equal(res.status, 400, String(bad));
      assert.equal((await res.json()).error, "invalid_files");
    }
    // The same key twice, and an unknown document kind.
    for (const files of [{ ...FULL.files, ADDRESS_PROOF: "keyA_id_000001" }, { ...FULL.files, PASSPORT: "keyA_vat_00004" }]) {
      const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, files }), slugParams("store-a"));
      assert.equal(res.status, 400);
    }
    assert.equal(db.applications.length, 0);
    assert.equal(db.files.length, 0);
    assert.deepEqual(state.scheduled, []);
  });

  test("the store comes from the URL and the owner check, never the body", async () => {
    signIn(OWNER_A);
    const res = await R.owner.PUT(
      request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, shopId: "shop_b" }),
      slugParams("store-a")
    );
    assert.equal(res.status, 200);
    assert.deepEqual(db.applications.map((a) => a.shopId), ["shop_a"]);
  });

  test("text answers are required, bounded and plain", async () => {
    assert.equal(R.lib.normalizeTextAnswer("  https://x.com/a  ", 500), "https://x.com/a");
    assert.equal(R.lib.normalizeTextAnswer("ab", 500), null);
    assert.equal(R.lib.normalizeTextAnswer("x".repeat(501), 500), null);
    assert.equal(R.lib.normalizeTextAnswer("bad\u0000", 500), null);
    assert.equal(R.lib.normalizeTextAnswer(5, 500), null);
    signIn(OWNER_A);
    for (const [body, error] of [
      [{ ...FULL, websiteOrSocial: "" }, "invalid_website"],
      [{ ...FULL, nationalAddress: "x".repeat(301) }, "invalid_address"],
      [{ hasSaudiDocuments: "yes" }, "invalid_answer"],
    ] as const) {
      const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, body), slugParams("store-a"));
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error, error);
    }
  });

  test("an update keeps saved files unless replaced; a file that failed the scan must be replaced", async () => {
    signIn(OWNER_A);
    await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, FULL), slugParams("store-a"));
    state.scheduled = [];
    // Only the text changes: the saved files stay.
    let res = await R.owner.PUT(
      request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, websiteOrSocial: "https://store-a.example", files: {} }),
      slugParams("store-a")
    );
    assert.equal(res.status, 200);
    assert.equal(db.files.length, 4);
    assert.deepEqual(state.scheduled, []);
    // The ID failed the scan: it no longer counts until replaced.
    db.assets.find((a) => a.key === "keyA_id_000001")!.scanStatus = "UNSAFE";
    res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, files: {} }), slugParams("store-a"));
    assert.equal(res.status, 400);
    assert.deepEqual((await res.json()).missing, ["OWNER_NATIONAL_ID"]);
    db.assets.push(asset("keyA_id_new_08", "shop_a", "u_owner_a"));
    res = await R.owner.PUT(
      request("PUT", `${BASE}/store-a/payment-documents`, { ...FULL, files: { OWNER_NATIONAL_ID: "keyA_id_new_08" } }),
      slugParams("store-a")
    );
    assert.equal(res.status, 200);
    assert.equal(db.files.find((f) => f.kind === "OWNER_NATIONAL_ID")!.fileKey, "keyA_id_new_08");
    assert.deepEqual(state.scheduled, ["keyA_id_new_08"]);
  });

  test("a later \"no\" cannot hide documents already submitted", async () => {
    signIn(OWNER_A);
    await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, FULL), slugParams("store-a"));
    const res = await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, { hasSaudiDocuments: false }), slugParams("store-a"));
    assert.equal(res.status, 409);
    assert.equal(db.applications[0].status, "SUBMITTED");
  });

  test("logs never carry the answers, file names or keys", async () => {
    signIn(OWNER_A);
    await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, FULL), slugParams("store-a"));
    const text = JSON.stringify(logged);
    assert.ok(!text.includes("King Fahd"), "no address");
    assert.ok(!text.includes("instagram"), "no website");
    assert.ok(!text.includes("keyA_"), "no keys or file names");
  });
});

/* ------------------------------------------------------------------ */
/* Opening a document                                                  */
/* ------------------------------------------------------------------ */

describe("opening a document: owner and founder admin only, scanned, short-lived, logged", () => {
  async function submitA() {
    signIn(OWNER_A);
    await R.owner.PUT(request("PUT", `${BASE}/store-a/payment-documents`, FULL), slugParams("store-a"));
    return db.files.find((f) => f.kind === "OWNER_NATIONAL_ID")!;
  }

  test("not opened until the scan passed", async () => {
    const file = await submitA();
    const res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 409);
    assert.deepEqual(state.signed, []);
    assert.equal(db.log.length, 0);
  });

  test("the owner opens their own scanned document through a one-minute link, and it is logged", async () => {
    const file = await submitA();
    db.assets.find((a) => a.key === file.fileKey)!.scanStatus = "SAFE";
    const res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 302);
    assert.ok(res.headers.get("location")!.startsWith("https://signed.example.test/"));
    assert.equal(res.headers.get("cache-control"), "no-store, must-revalidate");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.deepEqual(state.signed, [{ key: file.fileKey, ttl: 60 }]);
    assert.deepEqual(db.log, [
      { shopId: "shop_a", fileId: file.id, kind: "OWNER_NATIONAL_ID", actorRole: "OWNER", actorEmail: OWNER_A },
    ]);
  });

  test("one store cannot open another store's document, even with its id", async () => {
    const file = await submitA();
    db.assets.find((a) => a.key === file.fileKey)!.scanStatus = "SAFE";
    // B, through B's own store URL, naming A's file id.
    signIn(OWNER_B);
    let res = await R.ownerFile.GET(request("GET", `${BASE}/store-b/payment-documents/files/${file.id}`), fileParams("store-b", file.id));
    assert.equal(res.status, 404);
    // B, through A's store URL.
    res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 403);
    // B's own list shows nothing of A's.
    res = await R.owner.GET(request("GET", `${BASE}/store-b/payment-documents`), slugParams("store-b"));
    assert.deepEqual((await res.json()).files, []);
    // Signed out.
    signIn(null);
    res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 401);
    assert.deepEqual(state.signed, []);
    assert.equal(db.log.length, 0);
  });

  test("the founder admin opens it through the admin route, logged as ADMIN; sellers and the signed-out cannot", async () => {
    const file = await submitA();
    db.assets.find((a) => a.key === file.fileKey)!.scanStatus = "SAFE";
    const url = `https://saiflow.test/api/admin/payment-documents/files/${file.id}`;
    const params = { params: Promise.resolve({ fileId: file.id }) };
    for (const email of [OWNER_A, OWNER_B, MEMBER_A]) {
      signIn(email);
      assert.equal((await R.adminFile.GET(request("GET", url), params)).status, 403, email);
    }
    signIn(null);
    assert.equal((await R.adminFile.GET(request("GET", url), params)).status, 401);
    assert.deepEqual(state.signed, []);

    signIn(ADMIN);
    const res = await R.adminFile.GET(request("GET", url), { params: Promise.resolve({ fileId: file.id }) });
    assert.equal(res.status, 302);
    assert.deepEqual(db.log.map((row) => [row.actorRole, row.actorEmail, row.shopId]), [["ADMIN", ADMIN, "shop_a"]]);
  });

  test("a file row pointing at an object of another store or route is not opened", async () => {
    const file = await submitA();
    const a = db.assets.find((x) => x.key === file.fileKey)!;
    a.scanStatus = "SAFE";
    a.route = "PRODUCT_FILE";
    signIn(OWNER_A);
    let res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 404);
    a.route = "PAYMENT_DOCUMENT";
    a.shopId = "shop_b";
    res = await R.ownerFile.GET(request("GET", `${BASE}/store-a/payment-documents/files/${file.id}`), fileParams("store-a", file.id));
    assert.equal(res.status, 404);
    assert.deepEqual(state.signed, []);
  });
});

/* ------------------------------------------------------------------ */
/* Rules, admin list, scanning and copy                                */
/* ------------------------------------------------------------------ */

describe("rules", () => {
  test("only PDF, JPEG and PNG pass as documents, decided from the bytes' policy", () => {
    assert.equal(R.lib.isAllowedPaymentDocumentPolicy({ kind: "pdf", restrictToExtensions: [".pdf"] }), true);
    assert.equal(R.lib.isAllowedPaymentDocumentPolicy({ kind: "image", restrictToExtensions: [".jpg", ".jpeg"] }), true);
    assert.equal(R.lib.isAllowedPaymentDocumentPolicy({ kind: "image", restrictToExtensions: [".png"] }), true);
    for (const policy of [
      { kind: "image", restrictToExtensions: [".gif"] },
      { kind: "image", restrictToExtensions: [".webp"] },
      { kind: "image", restrictToExtensions: [".heic"] },
      { kind: "image", restrictToExtensions: [] },
      { kind: "zip", restrictToExtensions: [".zip"] },
      { kind: "docx", restrictToExtensions: [".docx"] },
      { kind: "txt", restrictToExtensions: [".txt"] },
      { kind: "video", restrictToExtensions: [".mp4"] },
    ]) {
      assert.equal(R.lib.isAllowedPaymentDocumentPolicy(policy), false, JSON.stringify(policy));
    }
  });

  test("the upload route is private, owner-only and accepts PDF/JPEG/PNG only", () => {
    const config = read("lib/upload-config.ts");
    const block = config.slice(config.indexOf("export const PAYMENT_DOCUMENT_CONFIG"));
    assert.deepEqual([...block.matchAll(/^\s+("?[\w/]+"?):/gm)].map((m) => m[1]), ["pdf", '"image/jpeg"', '"image/png"']);
    assert.equal((block.match(/\.\.\.PRIVATE_DELIVERABLE/g) ?? []).length, 3);
    const core = read("app/api/uploadthing/core.ts");
    assert.ok(/paymentDocument: f\(PAYMENT_DOCUMENT_CONFIG\)\s*\.input\(shopScopedUpload\)\s*\.middleware\(requireShopOwner\)/.test(core));
    // The client gets the key, never a URL.
    const route = core.slice(core.indexOf("paymentDocument: f("));
    assert.ok(route.includes("return { key: args.file.key };"));
  });

  test("admin list statuses: submitted, no Saudi documents, not started", () => {
    assert.equal(R.lib.listStatus(null), "NOT_STARTED");
    assert.equal(R.lib.listStatus({ status: "SUBMITTED" }), "SUBMITTED");
    assert.equal(R.lib.listStatus({ status: "NO_SAUDI_DOCUMENTS" }), "NO_SAUDI_DOCUMENTS");
    assert.deepEqual(R.lib.shopWhereForStatus("NOT_STARTED"), { paymentDocuments: { is: null } });
    assert.deepEqual(R.lib.shopWhereForStatus("SUBMITTED"), { paymentDocuments: { is: { status: "SUBMITTED" } } });
    assert.deepEqual(R.lib.shopWhereForStatus(null), {});
  });

  test("the admin pages sit under the admin layout and email nothing", () => {
    for (const file of [
      "app/dashboard/admin/payment-documents/page.tsx",
      "app/dashboard/admin/payment-documents/[shopId]/page.tsx",
      "app/api/admin/payment-documents/files/[fileId]/route.ts",
      "app/api/shops/[slug]/payment-documents/route.ts",
      "lib/payment-documents-delivery.ts",
    ]) {
      const src = read(file);
      assert.ok(!/sendEmail|resend|@\/lib\/email|@\/lib\/notify/i.test(src), `${file} sends nothing`);
    }
    assert.ok(read("app/dashboard/admin/page.tsx").includes('href="/dashboard/admin/payment-documents"'));
  });
});

describe("founder admin pages check the admin themselves", () => {
  test("each admin page checks the session and the admin list before loading data", () => {
    for (const file of [
      "app/dashboard/admin/payment-documents/page.tsx",
      "app/dashboard/admin/payment-documents/[shopId]/page.tsx",
    ]) {
      const src = read(file);
      const check = src.indexOf("isAdminEmail(session.user.email)");
      const firstQuery = src.indexOf("prisma.");
      assert.ok(src.includes("getServerSession(authOptions)"), `${file} reads the session`);
      assert.ok(check > 0, `${file} checks the admin list`);
      assert.ok(firstQuery > check, `${file} checks before its first query`);
    }
  });
});

describe("copy: Arabic and English, no payment company, no fee amount, no approval time", () => {
  const ar = JSON.parse(read("messages/ar.json"));
  const en = JSON.parse(read("messages/en.json"));

  test("the exact Arabic wording from the brief", () => {
    const p = ar.paymentDocuments;
    assert.equal(ar.dashboard.shop.paymentDocuments, "مستندات بوابة الدفع");
    assert.equal(p.title, "مستندات بوابة الدفع");
    assert.equal(p.question, "هل لديك مستندات سعودية؟ (حساب بنكي سعودي / آيبان سعودي، وسجل تجاري سعودي أو وثيقة عمل حر سعودية)");
    assert.equal(p.later, "هذا المسار بيتفعّل لك لاحقًا.");
    assert.equal(p.feeNote, "هذه الخدمة ستكون برسوم. قيمة الرسوم لم تُحدد بعد، ويمكنك رفض الرسوم لاحقًا إذا ما ناسبتك.");
    assert.equal(p.kinds.OWNER_NATIONAL_ID, "الهوية الوطنية لصاحب المؤسسة");
    assert.equal(p.kinds.BUSINESS_REGISTRATION, "السجل التجاري أو وثيقة العمل الحر");
    assert.equal(p.kinds.IBAN_CERTIFICATE, "شهادة الآيبان البنكي، والحساب البنكي مرتبط بالسجل التجاري أو وثيقة العمل الحر");
    assert.equal(p.kinds.VAT_CERTIFICATE, "شهادة ضريبة القيمة المضافة، إن وجدت");
    assert.equal(p.websiteLabel, "رابط الموقع الإلكتروني أو صفحات التواصل الاجتماعي الخاصة بالنشاط");
    assert.equal(p.addressLabel, "العنوان الوطني");
    assert.equal(p.kinds.ADDRESS_PROOF, "إثبات العنوان");
    assert.equal(en.paymentDocuments.title, "Payment gateway documents");
  });

  test("the question is about documents, not nationality", () => {
    for (const text of [ar.paymentDocuments.question, en.paymentDocuments.question]) {
      assert.ok(!/جنسي|مواطن|nationality|citizen|are you saudi/i.test(text), text);
    }
  });

  test("Arabic and English have the same keys", () => {
    const keys = (o: Record<string, unknown>, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
    assert.deepEqual(keys(ar.paymentDocuments).sort(), keys(en.paymentDocuments).sort());
    assert.deepEqual(keys(ar.admin.paymentDocuments).sort(), keys(en.admin.paymentDocuments).sort());
  });

  test("no payment company, fee amount or approval time anywhere in this feature", () => {
    const texts = [
      JSON.stringify(ar.paymentDocuments),
      JSON.stringify(en.paymentDocuments),
      JSON.stringify(ar.admin.paymentDocuments),
      JSON.stringify(en.admin.paymentDocuments),
      read("app/dashboard/shop/[slug]/payment-documents/PaymentDocumentsForm.tsx"),
      read("app/dashboard/admin/payment-documents/page.tsx"),
      read("app/dashboard/admin/payment-documents/[shopId]/page.tsx"),
      read("lib/payment-documents.ts"),
    ];
    for (const text of texts) {
      assert.ok(!/paymob|باي ?موب|geidea|جيديا|moyasar|ميسر|hyperpay|tap payments|stripe|paypal|checkout\.com/i.test(text));
      assert.ok(!/\d+(\.\d+)?\s*(SAR|ريال|ر\.س|%)/i.test(text), "no fee amount");
      assert.ok(!/\d+\s*(business )?(days?|hours?|weeks?|أيام|يوم|ساعة|أسبوع)/i.test(text), "no approval time");
    }
  });
});
