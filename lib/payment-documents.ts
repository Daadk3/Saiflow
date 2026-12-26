/**
 * Payment gateway documents ("مستندات بوابة الدفع"): the rules.
 *
 * A store owner answers one question (does the business have Saudi
 * documents?) and, on yes, uploads the documents an official payment gateway
 * asks for. This module holds what both the owner's routes and the founder
 * admin's routes must agree on:
 *
 * - who may open a store's documents (its OWNER, or the founder admin), and
 *   the one place that decision is made for the owner;
 * - which documents exist and which are required;
 * - how the two text answers are cleaned;
 * - which file formats a document may be.
 *
 * Nothing here names a payment company, states a fee or an approval time,
 * reads file bytes, or logs anything a document contains.
 */
import type { PaymentDocumentKind, PaymentDocumentsStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Every document, in the order the form shows them. */
export const PAYMENT_DOCUMENT_KINDS = [
  "OWNER_NATIONAL_ID",
  "BUSINESS_REGISTRATION",
  "IBAN_CERTIFICATE",
  "VAT_CERTIFICATE",
  "ADDRESS_PROOF",
] as const satisfies readonly PaymentDocumentKind[];

/** The VAT certificate is the only optional file ("إن وجدت"). */
export const OPTIONAL_PAYMENT_DOCUMENT_KINDS: ReadonlySet<PaymentDocumentKind> = new Set(["VAT_CERTIFICATE"]);

export const REQUIRED_PAYMENT_DOCUMENT_KINDS = PAYMENT_DOCUMENT_KINDS.filter(
  (kind) => !OPTIONAL_PAYMENT_DOCUMENT_KINDS.has(kind)
);

export function isPaymentDocumentKind(value: unknown): value is PaymentDocumentKind {
  return typeof value === "string" && (PAYMENT_DOCUMENT_KINDS as readonly string[]).includes(value);
}

/**
 * What the founder admin's list shows for a store. NOT_STARTED is the absence
 * of a row, not a stored value.
 */
export type PaymentDocumentsListStatus = PaymentDocumentsStatus | "NOT_STARTED";

export function listStatus(application: { status: PaymentDocumentsStatus } | null | undefined): PaymentDocumentsListStatus {
  return application ? application.status : "NOT_STARTED";
}

/* ------------------------------------------------------------------ */
/* File formats                                                        */
/* ------------------------------------------------------------------ */

/**
 * The formats a document may be, decided from the BYTES by the scanner
 * (lib/scan/policy `resolveContentPolicy`). The upload route's type list
 * (lib/upload-config PAYMENT_DOCUMENT_CONFIG) only filters what the browser
 * claims; a ZIP, Word file, video or anything else that is not a PDF or a
 * JPEG/PNG photo is UNSAFE here even when it is clean.
 */
export const PAYMENT_DOCUMENT_POLICY_KINDS: ReadonlySet<string> = new Set(["pdf", "image"]);
export const PAYMENT_DOCUMENT_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([".jpg", ".jpeg", ".png"]);

export function isAllowedPaymentDocumentPolicy(policy: { kind: string; restrictToExtensions: readonly string[] }): boolean {
  if (!PAYMENT_DOCUMENT_POLICY_KINDS.has(policy.kind)) return false;
  if (policy.kind === "pdf") return true;
  // An image policy names its extensions (jpeg → .jpg/.jpeg, png → .png).
  // GIF, WebP, HEIC and AVIF are images but not accepted documents.
  return (
    policy.restrictToExtensions.length > 0 &&
    policy.restrictToExtensions.every((ext) => PAYMENT_DOCUMENT_IMAGE_EXTENSIONS.has(ext))
  );
}

/* ------------------------------------------------------------------ */
/* Text answers                                                        */
/* ------------------------------------------------------------------ */

export const WEBSITE_OR_SOCIAL_MAX = 500;
export const NATIONAL_ADDRESS_MAX = 300;

// Control characters other than tab and newline are refused, not stripped:
// a value we do not accept is not quietly turned into one we do.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * A required free-text answer: trimmed, inner runs of spaces kept as typed
 * (addresses use them), at least 3 characters, at most `max`. Returns null
 * when it is missing or not acceptable.
 */
export function normalizeTextAnswer(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (text.length < 3 || text.length > max) return null;
  if (CONTROL.test(text)) return null;
  return text;
}

/* ------------------------------------------------------------------ */
/* Who may open a store's documents                                    */
/* ------------------------------------------------------------------ */

export type OwnerAccess =
  | { ok: true; shopId: string; shopName: string; userId: string }
  | { ok: false; status: 401 | 403 | 404 };

/**
 * The single owner check for this feature, used by the page AND every owner
 * route, so the page and the data it loads cannot disagree.
 *
 * - no session → 401
 * - no such store → 404
 * - signed in, but not this store's OWNER (another store's seller, a MEMBER
 *   of this store, the founder admin) → 403
 *
 * The founder admin is refused here on purpose: the admin reviews through
 * /dashboard/admin/payment-documents, which keeps its own check and its own
 * access log entry. The store comes from the URL slug and the membership row,
 * never from a request body.
 */
export async function paymentDocumentsOwnerAccess(
  slug: string,
  email: string | null | undefined
): Promise<OwnerAccess> {
  if (!email) return { ok: false, status: 401 };
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 200) return { ok: false, status: 404 };

  const shop = await prisma.shop.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      shopUsers: { select: { role: true, userId: true, user: { select: { email: true } } } },
    },
  });
  if (!shop) return { ok: false, status: 404 };

  const owner = shop.shopUsers.find(
    (member) => member.role === "OWNER" && member.user.email.toLowerCase() === email.toLowerCase()
  );
  if (!owner) return { ok: false, status: 403 };
  return { ok: true, shopId: shop.id, shopName: shop.name, userId: owner.userId };
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

/** The coarse state a document's scan is in, as the owner and admin see it. */
export type DocumentScanState = "checking" | "ready" | "failed";

export function documentScanState(scanStatus: string | null | undefined): DocumentScanState {
  if (scanStatus === "SAFE") return "ready";
  if (scanStatus === "UNSAFE") return "failed";
  // PENDING_SCAN, SCAN_ERROR (retried by the worker) or a missing asset.
  return "checking";
}

export type DocumentFileView = {
  id: string;
  kind: PaymentDocumentKind;
  name: string;
  scan: DocumentScanState;
  uploadedAt: string;
};

/**
 * Load one store's application and its files' scan states. Every query is
 * scoped by `shopId`: a file row from another store is never read, even if
 * its id were known.
 */
export async function loadApplication(shopId: string) {
  const application = await prisma.paymentDocumentApplication.findUnique({
    where: { shopId },
    select: {
      id: true,
      shopId: true,
      hasSaudiDocuments: true,
      status: true,
      websiteOrSocial: true,
      nationalAddress: true,
      submittedAt: true,
      updatedAt: true,
    },
  });
  if (!application || application.shopId !== shopId) return { application: null, files: [] as DocumentFileView[] };

  const rows = await prisma.paymentDocumentFile.findMany({
    where: { applicationId: application.id, shopId },
    select: { id: true, kind: true, fileKey: true, updatedAt: true },
  });
  const assets = rows.length
    ? await prisma.fileAsset.findMany({
        where: { key: { in: rows.map((row) => row.fileKey) }, shopId, route: "PAYMENT_DOCUMENT" },
        select: { key: true, name: true, scanStatus: true },
      })
    : [];
  const byKey = new Map(assets.map((asset) => [asset.key, asset]));
  const order = (kind: PaymentDocumentKind) => (PAYMENT_DOCUMENT_KINDS as readonly string[]).indexOf(kind);
  const files: DocumentFileView[] = rows
    .map((row) => {
      const asset = byKey.get(row.fileKey);
      return {
        id: row.id,
        kind: row.kind,
        name: asset?.name ?? "",
        scan: documentScanState(asset?.scanStatus),
        uploadedAt: row.updatedAt.toISOString(),
      };
    })
    .sort((a, b) => order(a.kind) - order(b.kind));

  return { application, files };
}

export function applicationView(
  loaded: Awaited<ReturnType<typeof loadApplication>>
): {
  status: PaymentDocumentsListStatus;
  hasSaudiDocuments: boolean | null;
  websiteOrSocial: string | null;
  nationalAddress: string | null;
  submittedAt: string | null;
  files: DocumentFileView[];
} {
  const { application, files } = loaded;
  return {
    status: listStatus(application),
    hasSaudiDocuments: application ? application.hasSaudiDocuments : null,
    websiteOrSocial: application?.websiteOrSocial ?? null,
    nationalAddress: application?.nationalAddress ?? null,
    submittedAt: application?.submittedAt ? application.submittedAt.toISOString() : null,
    files: application?.status === "SUBMITTED" ? files : [],
  };
}

/* ------------------------------------------------------------------ */
/* Opening a file                                                      */
/* ------------------------------------------------------------------ */

/** How long a document link stays valid. Within lib/storage's 30–300s bounds. */
export const DOCUMENT_LINK_TTL_SECONDS = 60;

/** Headers on every document redirect and refusal: never cached, never referred. */
export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, must-revalidate",
  "Referrer-Policy": "no-referrer",
} as const;

/* ------------------------------------------------------------------ */
/* Founder admin list                                                  */
/* ------------------------------------------------------------------ */

export const ADMIN_LIST_PAGE_SIZE = 50;
export const ADMIN_STATUS_FILTERS = ["SUBMITTED", "NO_SAUDI_DOCUMENTS", "NOT_STARTED"] as const;
export type AdminStatusFilter = (typeof ADMIN_STATUS_FILTERS)[number];

export function parseStatusFilter(value: unknown): AdminStatusFilter | null {
  return typeof value === "string" && (ADMIN_STATUS_FILTERS as readonly string[]).includes(value)
    ? (value as AdminStatusFilter)
    : null;
}

export function parseListPage(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  return Number.isSafeInteger(page) && page >= 1 && page <= 10_000 ? page : 1;
}

/** The Prisma filter on Shop for one status. NOT_STARTED is "no row". */
export function shopWhereForStatus(status: AdminStatusFilter | null) {
  if (status === null) return {};
  if (status === "NOT_STARTED") return { paymentDocuments: { is: null } };
  return { paymentDocuments: { is: { status } } };
}
