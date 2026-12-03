/**
 * The scan pipeline.
 *
 * Order matters and is deliberate:
 *
 *   1. claim the attempt (persisted BEFORE any work, so a crash still counts)
 *   2. read the private bytes by key
 *   3. hash exactly those bytes
 *   4. establish the format from those bytes
 *   5. apply SaiFlow's structural policy — a rejection here costs no scan
 *   6. ask the provider
 *   7. persist the verdict, bound to the key that was scanned
 *
 * Every failure between steps 2 and 6 becomes SCAN_ERROR. There is no path to
 * SAFE that skips a successful provider verdict, and no path at all from an
 * exception to SAFE.
 */

import { createHash, randomUUID } from "node:crypto";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MAX_SCANNABLE_BYTES, readPrivateObject } from "@/lib/storage/provider";
import { notifyAdminsProductReadyForReview } from "@/lib/notify";
import { SAFE_DELIVERABLE_WHERE } from "@/lib/file-safety";
import { extractFileFacts } from "@/lib/file-facts";
import { noUnsafeExtrasWhere } from "@/lib/product-deliverables";
import type { FileContentFacts } from "@/lib/review-checklist";
import { refreshReviewChecks } from "@/lib/review-checks-store";
import { isAllowedPaymentDocumentPolicy } from "@/lib/payment-documents";
import { cloudmersiveProvider } from "./cloudmersive";
import {
  providerRestrictToExtensions,
  resolveContentPolicy,
  structuralVerdict,
  verdictFromFindings,
} from "./policy";
import {
  formatFailureDetail,
  isRetryableFailure,
  type ScanProvider,
} from "./provider";

/** Total attempts across invocations before a file is left terminally errored. */
export const MAX_SCAN_ATTEMPTS = 3;

/**
 * How long a worker may hold a claim before another may take it over.
 *
 * Comfortably longer than the worker's own 300s budget, so a live worker is
 * never overtaken mid-scan, while one that died still frees its asset.
 */
export const SCAN_LEASE_MS = 10 * 60_000;

export type ScanRunOutcome =
  | "SAFE"
  | "UNSAFE"
  | "SCAN_ERROR"
  | "SKIPPED_SETTLED"
  | "SKIPPED_ATTEMPTS_EXHAUSTED"
  | "SKIPPED_BACKOFF"
  | "SKIPPED_WRONG_ROUTE"
  | "SKIPPED_NOT_ATTACHED"
  | "SKIPPED_NOT_CLAIMED"
  | "STALE_CLAIM"
  | "NOT_FOUND"
  | "PROVIDER_UNCONFIGURED";

export interface ScanRunReport {
  key: string;
  outcome: ScanRunOutcome;
  /** Short category, never a provider payload and never file contents. */
  reason?: string;
}

interface RetryState {
  scanStatus: string;
  scanAttempts: number;
  scanAt: Date | null;
}

/**
 * Backoff between invocations rather than inside one.
 *
 * Sleeping inside a serverless function burns the duration budget the scan
 * itself needs, so a failed attempt simply becomes ineligible until enough
 * time has passed: 1, 2 then 4 minutes.
 */
export function backoffMs(attempts: number): number {
  return 2 ** attempts * 60_000;
}

export function isEligibleNow(asset: RetryState, now: Date = new Date()): boolean {
  if (asset.scanStatus === "SAFE" || asset.scanStatus === "UNSAFE") return false;
  if (asset.scanAttempts >= MAX_SCAN_ATTEMPTS) return false;
  if (!asset.scanAt) return true;
  return now.getTime() - asset.scanAt.getTime() >= backoffMs(asset.scanAttempts);
}

export function sha256Hex(bytes: Uint8Array): string {
  // No Buffer.from copy: update() accepts a Uint8Array, and at a 128MB
  // ceiling a redundant copy would add a full-size buffer to peak memory.
  return createHash("sha256").update(bytes).digest("hex");
}


/**
 * The upload routes whose bytes are scanned: a seller's deliverable, and a
 * store owner's private payment gateway document (scanned the same way, but
 * never sold and never attached to a product). Thumbnails, logos and covers
 * are public raster images and are never scanned.
 */
const SCANNED_ROUTES = ["PRODUCT_FILE", "PAYMENT_DOCUMENT"] as const;

/* ------------------------------------------------------------------ */
/* Atomic claim                                                        */
/* ------------------------------------------------------------------ */

/**
 * Backoff expressed as WHERE clauses so eligibility is decided by the
 * database, not by a value this process read a moment ago.
 *
 * Attempts can only be 0, 1 or 2 while a row is still eligible, so the ladder
 * is enumerable rather than approximate: 1, 2 then 4 minutes.
 */
function backoffClauses(now: Date): Prisma.FileAssetWhereInput[] {
  const clauses: Prisma.FileAssetWhereInput[] = [{ scanAt: null }];
  for (let attempts = 0; attempts < MAX_SCAN_ATTEMPTS; attempts++) {
    clauses.push({
      scanAttempts: attempts,
      scanAt: { lt: new Date(now.getTime() - backoffMs(attempts)) },
    });
  }
  return clauses;
}

/**
 * Take exclusive ownership of one scan attempt.
 *
 * This is a single conditional UPDATE. Postgres serialises it, so of two
 * workers racing for the same asset exactly one sees `count === 1`; the other
 * matches nothing and stops before spending a provider call. Reading
 * eligibility and then writing separately — which is what this replaces —
 * let both pass the read and both scan.
 *
 * The same statement increments the attempt counter, so attempts can never
 * exceed MAX_SCAN_ATTEMPTS regardless of concurrency: the `lt` guard and the
 * increment are the same atomic operation.
 */
async function claimScan(
  key: string,
  now: Date
): Promise<{ claimed: true; token: string } | { claimed: false }> {
  const token = randomUUID();
  const leaseCutoff = new Date(now.getTime() - SCAN_LEASE_MS);

  const result = await prisma.fileAsset.updateMany({
    where: {
      key,
      // Quota: only real deliverables and payment documents are ever scanned.
      route: { in: [...SCANNED_ROUTES] },
      // Settled verdicts are never reclaimed, so UNSAFE cannot be revisited.
      scanStatus: { in: ["PENDING_SCAN", "SCAN_ERROR"] },
      scanAttempts: { lt: MAX_SCAN_ATTEMPTS },
      AND: [
        // Free, or held by a worker that has plainly died.
        { OR: [{ scanClaimToken: null }, { scanClaimedAt: { lt: leaseCutoff } }] },
        { OR: backoffClauses(now) },
      ],
    },
    data: {
      scanAttempts: { increment: 1 },
      scanAt: now,
      scanClaimToken: token,
      scanClaimedAt: now,
    },
  });

  return result.count === 1 ? { claimed: true, token } : { claimed: false };
}

/**
 * Write the verdict, but only if this worker still holds the claim.
 *
 * Two guards, each closing a different race:
 *
 *   scanClaimToken: token   — a worker whose lease expired and was taken over
 *                             cannot write a verdict for bytes someone else
 *                             has since re-scanned.
 *   scanStatus: unsettled   — once SAFE or UNSAFE is recorded it is terminal,
 *                             so a slow worker cannot overwrite UNSAFE with a
 *                             later SAFE.
 *
 * Product propagation happens only when that conditional update actually
 * matched, inside the same transaction. A stale worker changes nothing at all.
 *
 * Returns which attached products were bound to a SAFE verdict and still
 * await a decision: the set THIS transaction moved, decided inside it, so
 * the founder can be told about exactly those and nothing a concurrent
 * reconciliation moved instead.
 */
async function finalizeVerdict(params: {
  key: string;
  token: string;
  status: "SAFE" | "UNSAFE" | "SCAN_ERROR";
  reason: string | null;
  sha256: string | null;
  providerId: string;
  /** Review-checklist facts about the bytes (lib/file-facts), or null when they were not read. */
  contentFacts?: FileContentFacts | null;
}): Promise<{ written: boolean; readyForReview: string[]; productIds: string[] }> {
  const { key, token, status, reason, sha256, providerId, contentFacts = null } = params;
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const finalized = await tx.fileAsset.updateMany({
      where: {
        key,
        scanClaimToken: token,
        scanStatus: { in: ["PENDING_SCAN", "SCAN_ERROR"] },
      },
      data: {
        scanStatus: status,
        scanReason: reason,
        scanSha256: sha256,
        scanAt: now,
        scanClaimToken: null,
        scanClaimedAt: null,
        ...(contentFacts ? { contentFacts: contentFacts as unknown as Prisma.InputJsonValue } : {}),
      },
    });

    if (finalized.count !== 1) return { written: false, readyForReview: [], productIds: [] };

    // `where: { fileKey: key }` is the other half of the safety property. A
    // product pointed at a different upload has a different fileKey, matches
    // nothing, and keeps its own state — so a late verdict for file A can
    // never mark replacement file B safe.
    const affected = await tx.product.findMany({
      where: { fileKey: key },
      select: { id: true, moderationStatus: true },
    });

    await tx.product.updateMany({
      where: { fileKey: key },
      data: {
        fileScanStatus: status,
        fileScanKey: key,
        fileScanSha256: sha256,
        fileScanAt: now,
      },
    });

    // The same verdict, bound to the same key, on any extra file that uses it.
    // A product whose primary file is a different key is not updated above.
    await tx.productDeliverable?.updateMany({
      where: { fileKey: key },
      data: {
        fileScanStatus: status,
        fileScanKey: key,
        fileScanSha256: sha256,
        fileScanAt: now,
      },
    });

    // Products that sell this key only as an extra. Primary matches are
    // already in `affected` and are not listed twice. The audit row is
    // written for every such product. The founder is told only when this
    // verdict is SAFE and the whole kit is safe: primary safe, and no extra
    // short of SAFE for its own key. That second read happens after the
    // write above, so it sees this verdict.
    const seen = new Set(affected.map((product) => product.id));
    const extraHolders = (
      await tx.product.findMany({
        where: {
          ...(affected.length > 0 ? { id: { notIn: [...seen] } } : {}),
          deliverables: { some: { fileKey: key } },
        },
        select: { id: true, moderationStatus: true },
      })
    ).filter((product) => !seen.has(product.id));
    const pendingExtraIds = extraHolders
      .filter((product) => product.moderationStatus === "PENDING")
      .map((product) => product.id);
    // Primary and extra alike: the founder is told only when this verdict
    // is SAFE and the whole kit is safe. A safe primary with an unsafe
    // extra is not ready.
    const pendingPrimaryIds =
      status === "SAFE"
        ? affected.filter((product) => product.moderationStatus === "PENDING").map((product) => product.id)
        : [];
    const candidateIds = [...new Set([...pendingPrimaryIds, ...(status === "SAFE" ? pendingExtraIds : [])])];
    const kitReady =
      candidateIds.length === 0
        ? []
        : (
            await tx.product.findMany({
              where: {
                id: { in: candidateIds },
                moderationStatus: "PENDING",
                ...SAFE_DELIVERABLE_WHERE,
                ...noUnsafeExtrasWhere(),
              },
              select: { id: true },
            })
          )
            .map((product) => product.id)
            .filter((id) => candidateIds.includes(id));

    const scanned = [...affected, ...extraHolders];
    if (scanned.length > 0) {
      await tx.moderationEvent.createMany({
        data: scanned.map((product) => ({
          productId: product.id,
          action: "SCANNED" as const,
          actor: `scanner:${providerId}`,
          // Category only. No signature detail, no provider payload, no bytes.
          reason: reason
            ? `file-scan:${status.toLowerCase()}:${reason}`
            : `file-scan:${status.toLowerCase()}`,
          categories: reason ? [reason] : [],
          // A scan never moves the moderation state by itself.
          previousStatus: product.moderationStatus,
          newStatus: product.moderationStatus,
        })),
      });
    }

    return {
      written: true,
      productIds: scanned.map((product) => product.id),
      readyForReview: kitReady,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Pipeline                                                            */
/* ------------------------------------------------------------------ */

/**
 * Scan one stored object.
 *
 * Idempotent and quota-bounded: a settled file is skipped, a non-deliverable
 * is refused, and an object no product actually uses is never sent to the
 * provider.
 */
export async function scanFileAsset(
  key: string,
  opts: { provider?: ScanProvider; now?: Date } = {}
): Promise<ScanRunReport> {
  const provider = opts.provider ?? cloudmersiveProvider;
  const now = opts.now ?? new Date();

  const asset = await prisma.fileAsset.findUnique({ where: { key } });
  if (!asset) return { key, outcome: "NOT_FOUND" };

  // Quota: thumbnails, logos and covers are never scanned, even when a key is
  // requested explicitly. They are public raster images under different size
  // rules and are not sold to anyone.
  if (asset.route !== "PRODUCT_FILE" && asset.route !== "PAYMENT_DOCUMENT") {
    return { key, outcome: "SKIPPED_WRONG_ROUTE" };
  }
  const isPaymentDocument = asset.route === "PAYMENT_DOCUMENT";

  if (asset.scanStatus === "SAFE" || asset.scanStatus === "UNSAFE") {
    return { key, outcome: "SKIPPED_SETTLED" };
  }
  if (asset.scanAttempts >= MAX_SCAN_ATTEMPTS) {
    return { key, outcome: "SKIPPED_ATTEMPTS_EXHAUSTED" };
  }

  /**
   * Quota: only files a product actually uses are worth scanning.
   *
   * Without this, any seller could upload repeatedly and abandon the uploads,
   * spending a Cloudmersive call each time and starving the queue for
   * everyone else. Requiring an attachment in the SAME shop as the upload's
   * provenance also means a key cannot be queued on someone else's behalf.
   *
   * An extra file is attached on ProductDeliverable, not on Product.fileKey.
   * The queue already selects those rows. This check has to agree, or every
   * extra is reported as unattached and stays PENDING_SCAN forever.
   */
  //
  // A payment document is "attached" when its store's owner saved it to the
  // payment documents form, in the SAME shop. Never to a product.
  if (isPaymentDocument) {
    const savedToForm = await prisma.paymentDocumentFile?.findFirst?.({
      where: { fileKey: key, shopId: asset.shopId },
      select: { id: true },
    });
    if (!savedToForm) return { key, outcome: "SKIPPED_NOT_ATTACHED" };
  }
  const attachedAsPrimary = isPaymentDocument
    ? null
    : await prisma.product.findFirst({
        where: { fileKey: key, shopId: asset.shopId },
        select: { id: true },
      });
  // A test double that only models primary files has no extra lookup. No
  // row means the key is not an extra in this shop.
  const attachedAsExtra = attachedAsPrimary || isPaymentDocument
    ? null
    : await prisma.productDeliverable?.findFirst?.({
        where: { fileKey: key, product: { shopId: asset.shopId } },
        select: { id: true },
      });
  if (!isPaymentDocument && !attachedAsPrimary && !attachedAsExtra) {
    return { key, outcome: "SKIPPED_NOT_ATTACHED" };
  }

  // Refuse before spending anything if the provider cannot answer. Returning
  // early — rather than recording SCAN_ERROR — keeps an unconfigured
  // environment from manufacturing failures it never actually attempted, and
  // from burning the retry budget for them.
  if (!provider.isConfigured()) {
    return { key, outcome: "PROVIDER_UNCONFIGURED" };
  }

  // Everything above is advisory; THIS is the authoritative gate. The claim
  // re-evaluates eligibility inside a single atomic statement, so a decision
  // made from the stale read above cannot let a second worker through.
  const claim = await claimScan(key, now);
  if (!claim.claimed) return { key, outcome: "SKIPPED_NOT_CLAIMED" };
  const { token } = claim;

  // The products the SAFE transaction bound, for the notice below.
  let readyForReview: string[] = [];
  // Review-checklist facts, read from the bytes once they are in memory.
  let contentFacts: FileContentFacts | null = null;
  const settle = async (
    status: "SAFE" | "UNSAFE" | "SCAN_ERROR",
    reason: string | null,
    sha256: string | null
  ): Promise<ScanRunReport> => {
    const result = await finalizeVerdict({
      key,
      token,
      status,
      reason,
      sha256,
      providerId: provider.id,
      contentFacts,
    });
    if (!result.written) return { key, outcome: "STALE_CLAIM" };
    readyForReview = result.readyForReview;
    // The founder's checklist now reflects this verdict and these facts.
    // After the commit, and unable to affect it: refreshReviewChecks never
    // throws and only writes Product.reviewChecks.
    for (const productId of result.productIds) await refreshReviewChecks(productId);
    return reason
      ? { key, outcome: status, reason }
      : { key, outcome: status };
  };

  const read = await readPrivateObject(key, { maxBytes: MAX_SCANNABLE_BYTES });
  if (!read.ok) return settle("SCAN_ERROR", `storage_${read.reason}`, null);

  const bytes = read.bytes;
  // Flags for the founder's checklist only; never part of the verdict below.
  // extractFileFacts is bounded and never throws.
  // Not for a payment document: nothing is read out of an owner's ID or
  // bank papers beyond the format and the scan verdict.
  contentFacts = isPaymentDocument ? null : extractFileFacts(bytes);

  // Hashed before anything else touches the buffer, so the digest provably
  // describes the same bytes the provider is about to receive.
  let digest: string;
  try {
    digest = sha256Hex(bytes);
  } catch {
    return settle("SCAN_ERROR", "hash_failed", null);
  }

  const policy = resolveContentPolicy(bytes);
  if (!policy) {
    // The bytes are not one of the families SaiFlow sells. This is the check
    // that catches an executable uploaded as "application/pdf".
    return settle("UNSAFE", "unrecognised_format", digest);
  }

  // A payment document is a PDF, JPEG or PNG, decided from the bytes. A clean
  // ZIP, Word file, video or other image type is still not a document.
  if (isPaymentDocument && !isAllowedPaymentDocumentPolicy(policy)) {
    return settle("UNSAFE", "format_not_allowed", digest);
  }

  const structural = structuralVerdict(bytes, policy);
  if (structural.outcome === "REJECT") {
    return settle("UNSAFE", structural.reason, digest);
  }

  // Same fail-closed discipline as the provider verdict below, for the same
  // reason: `PolicyVerdict` is shared by both policy functions, so a third
  // outcome added to it reaches THIS call site too. Falling through here would
  // not settle SAFE by itself, but it would discard the structural result and
  // let a provider ALLOW carry the file to SAFE — an unverifiable structural
  // pass silently upgraded to a passing one. Only an explicit ALLOW continues.
  if (structural.outcome !== "ALLOW") {
    return settle("SCAN_ERROR", "unknown_verdict", digest);
  }

  let result;
  try {
    result = await provider.scan({
      bytes,
      fileName: asset.name,
      // Ordinary ZIP: container `.zip` plus accepted members (.md, .pdf, .docx, .txt, …).
      // The container check still uses policy.restrictToExtensions, which
      // stays [".zip"]. A restricted-format flag is still a rejection.
      restrictToExtensions: providerRestrictToExtensions(policy),
      allowHtml: policy.allowHtml,
      allowScripts: policy.allowScripts === true,
    });
  } catch {
    // A provider that throws is a provider that did not answer.
    return settle("SCAN_ERROR", "provider_threw", digest);
  }

  if (!result.ok) {
    // The reason is the only record of why a scan did not produce a verdict,
    // so it carries the failure, an optional non-sensitive detail, and whether
    // the failure was retryable — in that order.
    //
    // `provider_<failure>` is the stable prefix, and the only thing older and
    // newer rows share. The full string is NOT stable: a detail is inserted
    // before `_terminal`, so a row written before this change reads
    // `provider_bad_response_terminal` while one written after may read
    // `provider_bad_response_http_401_terminal`. Compare these rows by that
    // prefix; an exact match on a previous full reason will miss the detailed
    // ones.
    //
    // `formatFailureDetail` is the sink guard: it emits a short fixed token or
    // nothing at all, so nothing a provider returns can widen what is written
    // to this column. The retry decision is unchanged and does not consult the
    // detail — `isRetryableFailure` still reads the failure alone.
    const detail = formatFailureDetail(result.detail);
    const base = detail
      ? `provider_${result.failure}_${detail}`
      : `provider_${result.failure}`;
    const reason = isRetryableFailure(result.failure)
      ? base
      : `${base}_terminal`;
    return settle("SCAN_ERROR", reason, digest);
  }

  const verdict = verdictFromFindings(result.findings, policy);
  if (verdict.outcome === "REJECT") {
    return settle("UNSAFE", verdict.reason, digest);
  }

  // The scan completed and found nothing against the file, but could not
  // establish something we require. That is not a verdict on the file, so it
  // is not recorded as one: SCAN_ERROR keeps it unsellable — every gate treats
  // it exactly as it treats an unscanned file — while leaving it a state that
  // can be looked at again if the reason for it changes.
  //
  // Costs up to MAX_SCAN_ATTEMPTS provider calls, since SCAN_ERROR is
  // re-claimable. Accepted deliberately: the alternative brands legitimate
  // uploads unsafe forever.
  if (verdict.outcome === "UNVERIFIABLE") {
    return settle("SCAN_ERROR", verdict.reason, digest);
  }

  // Defence in depth. SAFE requires an explicit ALLOW and nothing else: a
  // verdict added later and not handled above must fail closed here rather
  // than reach the line below by falling through it.
  if (verdict.outcome !== "ALLOW") {
    return settle("SCAN_ERROR", "unknown_verdict", digest);
  }

  // The only path to SAFE: claimed, bytes read, hashed, format recognised,
  // structural policy passed, and an explicit parseable clean verdict whose
  // content-verified format agrees with ours.
  const report = await settle("SAFE", null, digest);

  // The verdict is committed; now tell the founder about the products that
  // transaction bound and that still await a decision. Strictly after the
  // transaction, and strictly unable to touch it: the notifier resolves to an
  // outcome and never throws, and even if it did, the report above is what
  // this function returns. A file no product has attached yet names nobody;
  // the attach-time reconciliation reports that product when it arrives.
  if (report.outcome === "SAFE" && readyForReview.length > 0) {
    try {
      await notifyAdminsProductReadyForReview(readyForReview, key);
    } catch {
      // Reported by the notifier itself; nothing here changes the verdict.
    }
  }
  return report;
}

/**
 * Keys awaiting a verdict.
 *
 * Every condition is evaluated in the database, including the attachment
 * requirement, and ONLY then ordered and limited.
 *
 * That ordering is the point. Fetching a fixed window of the oldest pending
 * assets and filtering attachment in memory afterwards let abandoned uploads
 * starve the queue: an unattached row never changes status, attempts or
 * timestamp, so it keeps its place at the front of `ORDER BY createdAt` and is
 * re-selected on every invocation. Roughly forty of them — which any
 * authenticated shop member can create and walk away from — would fill the
 * window, be filtered out, and return nothing, leaving genuine deliverables
 * permanently unscanned. Filtering before the LIMIT means an unattached row is
 * never selected at all, however many exist.
 *
 * Raw SQL because the EXISTS correlates FileAsset to Product (and to
 * PaymentDocumentFile) on
 * (fileKey, shopId), which is not a Prisma relation — Product.fileKey is a
 * plain column, not a foreign key. All values are bound parameters.
 */
export async function findScannableKeys(
  limit = 5,
  now: Date = new Date()
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    SELECT fa."key"
    FROM "FileAsset" fa
    WHERE fa."route"::text IN ('PRODUCT_FILE', 'PAYMENT_DOCUMENT')
      AND fa."scanStatus"::text IN ('PENDING_SCAN', 'SCAN_ERROR')
      AND fa."scanAttempts" < ${MAX_SCAN_ATTEMPTS}
      AND (
        fa."scanAt" IS NULL
        OR fa."scanAt" + (interval '1 minute' * power(2, fa."scanAttempts")) <= ${now}
      )
      AND (
        (
          fa."route"::text = 'PRODUCT_FILE'
          AND (
            EXISTS (
              SELECT 1
              FROM "Product" p
              WHERE p."fileKey" = fa."key"
                AND p."shopId" = fa."shopId"
            )
            OR EXISTS (
              SELECT 1
              FROM "ProductDeliverable" d
              JOIN "Product" p ON p."id" = d."productId"
              WHERE d."fileKey" = fa."key"
                AND p."shopId" = fa."shopId"
            )
          )
        )
        OR (
          fa."route"::text = 'PAYMENT_DOCUMENT'
          AND EXISTS (
            SELECT 1
            FROM "PaymentDocumentFile" pd
            WHERE pd."fileKey" = fa."key"
              AND pd."shopId" = fa."shopId"
          )
        )
      )
    ORDER BY fa."createdAt" ASC
    LIMIT ${limit}
  `;

  return rows.map((row) => row.key);
}
