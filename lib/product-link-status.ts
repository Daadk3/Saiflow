// TYPE ONLY. `lib/creator-file-status` imports `lib/file-safety`, which builds
// a Prisma where-clause at module load and must never enter a client bundle.
// A type import is erased at compile time, so this module stays safe to import
// from the dashboard — the same discipline the dashboard page already applies.
import type { CreatorFileStatus } from "@/lib/creator-file-status";

/**
 * What a creator is told about their permanent product link.
 *
 * FOUR STATES, NOT SEVEN. The creator does not need the moderation enum
 * crossed with the five file-safety states; they need to know whether the link
 * they are about to paste into TikTok works yet. So: it works, it will work,
 * it would work except this shop's sales switch is off, or it will not work
 * as things stand.
 *
 * PRESENTATIONAL ONLY. This decides wording. It does not decide reachability
 * and nothing may ever route an authorisation decision through it. Public
 * eligibility is `SAFE_DELIVERABLE_WHERE` on the server, re-evaluated per
 * request, and the product page refuses to render for anything it excludes.
 * If this function were wrong in the permissive direction, the consequence is
 * an over-optimistic sentence — not a reachable page.
 *
 * WHY IT MIRRORS RATHER THAN RE-DERIVES. `fileSafety` arrives already computed
 * by `creatorFileStatus()` on the server, from the same columns the checkout
 * and download gates read; `"ready"` is `deliverableGateReason() === "safe"`,
 * documented there as equivalent to `isDeliverableSafe` by construction. So
 * this maps a server verdict onto words. It does not open the scan columns and
 * form a second opinion, which is how a display value quietly becomes a
 * competing definition of safety.
 *
 * `isActive: false` IS A PRODUCT THE SELLER TOOK OFF SALE. Delete sets it
 * when the product has an order or a payment record, and the seller list
 * does not include those rows. If one is passed here anyway, it must not be
 * described as live: the public page and checkout already refuse it.
 * Omitted means the caller is looking at a product still on that list.
 */
export type ProductLinkStatus = "live" | "sales_off" | "reserved" | "rejected";

export interface ProductLinkStatusInput {
  /** Optional because the seller payload marks it optional. */
  moderationStatus?: "PENDING" | "APPROVED" | "REJECTED" | null;
  /** Coarse, server-derived. Never a raw scan enum. */
  fileSafety: CreatorFileStatus;
  /**
   * False when the seller has removed the product from sale. Absent on the
   * rows the seller list still shows.
   */
  isActive?: boolean;
  /**
   * False when the shop's sales switch is off. Absent means the caller did
   * not say, and the older wording stays. The dashboard always passes it.
   */
  salesEnabled?: boolean;
}

export function productLinkStatus({
  moderationStatus,
  fileSafety,
  isActive,
  salesEnabled,
}: ProductLinkStatusInput): ProductLinkStatus {
  // REJECTED wins over everything, including a file that passed its check.
  // A rejected product with a SAFE deliverable is the exact case where the
  // cheerful "live and ready to share" would be a lie, and it is reachable:
  // moderation rejects a listing on its content, which says nothing about the
  // bytes. Ordering this first is the whole reason precedence is pinned by a
  // test rather than left to the reader.
  if (moderationStatus === "REJECTED") return "rejected";

  // Taken off sale. Not a public link, even when the file passed and the
  // listing was approved. The seller list does not render these rows; this
  // is here so a payload that still carries one cannot call the link live.
  if (isActive === false) return "reserved";

  // Both halves required. Approved-but-unscanned is not public, and
  // scanned-but-unapproved is not public either. A shop whose sales switch
  // is off is not a public link, even when the file passed and the listing
  // was approved: saying "live" there would be a lie.
  if (moderationStatus === "APPROVED" && fileSafety === "ready") {
    if (salesEnabled === false) return "sales_off";
    return "live";
  }

  // Everything else — PENDING, undefined, or approved with a file still
  // checking, errored, blocked or absent. Reserved is the honest default: the
  // URL exists and belongs to this product, it just does not serve yet.
  return "reserved";
}

/** The message key, so the two surfaces cannot drift in their wording. */
export function productLinkStatusKey(
  status: ProductLinkStatus,
): "statusLive" | "statusSalesOff" | "statusReserved" | "statusRejected" {
  switch (status) {
    case "live":
      return "statusLive";
    case "sales_off":
      return "statusSalesOff";
    case "rejected":
      return "statusRejected";
    case "reserved":
      return "statusReserved";
  }
}
