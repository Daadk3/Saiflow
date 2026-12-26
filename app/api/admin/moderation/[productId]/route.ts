import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "../../../auth/authOptions";
import { isAdminEmail } from "@/lib/admin";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { runAfterResponse } from "@/lib/after-response";
import { notifyProductModerated } from "@/lib/notify";
import { SAFE_DELIVERABLE_WHERE, deliverableGateReason, isDeliverableSafe } from "@/lib/file-safety";
import { isChecklistPointId } from "@/lib/review-checklist";
import { hostedAccessReady } from "@/lib/hosted-access/validate";
import { HOSTED_ACCESS_READY_WHERE } from "@/lib/sellable";
import { extrasAreSafe, noUnsafeExtrasWhere, reviewedExtraKeysWhere } from "@/lib/product-deliverables";
import { notifyAgentKitLaunch } from "@/lib/agents/kit-launch";

/** Approval refused inside the transaction: the file changed after the check. */
class NotApprovable extends Error {}

// POST - Record a moderation decision for a product (admins only).
// Body: { action: "APPROVED" | "REJECTED", reason?: string, failedPoints?: number[] }
// failedPoints are the review-checklist points (1–8) the founder ticked as
// failed when rejecting; they are kept in the audit row's categories.
// Every decision is written to the append-only ModerationEvent audit log.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ productId: string }> }
) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    const session = await getServerSession(authOptions);
    if (!session?.user?.email || !isAdminEmail(session.user.email)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { productId } = await params;
    const { action, reason, failedPoints } = await req.json();
    // Unknown values are dropped, never stored: only 1–8, once each, in order.
    const checklistCategories =
      action === "REJECTED" && Array.isArray(failedPoints)
        ? [...new Set(failedPoints.filter(isChecklistPointId))].sort((a, b) => a - b).map((id) => `checklist:${id}`)
        : [];

    if (action !== "APPROVED" && action !== "REJECTED") {
      return NextResponse.json(
        { error: "Action must be APPROVED or REJECTED" },
        { status: 400 }
      );
    }
    if (action === "REJECTED" && (!reason || typeof reason !== "string" || !reason.trim())) {
      // Rejections without reasons are unappealable and unexplainable — refuse.
      return NextResponse.json(
        { error: "A reason is required when rejecting a product" },
        { status: 400 }
      );
    }

    const admin = await prisma.user.findFirst({
      where: { email: { equals: session.user.email, mode: "insensitive" } },
      select: { id: true },
    });
    if (!admin) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        moderationStatus: true,
        fileKey: true,
        fileScanStatus: true,
        fileScanKey: true,
        deliveryType: true,
        hostedAccess: { select: { accessUrl: true, instructions: true } },
        deliverables: { select: { fileKey: true, fileScanStatus: true, fileScanKey: true } },
      },
    });
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    // Approval means "fit to sell", and nothing is fit to sell without a
    // deliverable that passed its safety check. Approving a product with no
    // file, or one still scanning, failed or flagged, is refused with the
    // reason, so the review page can say why. Rejection needs no file.
    //
    // A HOSTED_ACCESS product has no file. It is approvable only with its
    // access record present and passing the link and instructions rules,
    // which the admin has read on the review page.
    const hosted = product.deliveryType === "HOSTED_ACCESS";
    if (action === "APPROVED" && hosted && !hostedAccessReady(product.hostedAccess)) {
      return NextResponse.json(
        { error: "not_approvable", reason: "hosted_access_missing" },
        { status: 409 }
      );
    }
    if (action === "APPROVED" && hosted && (!Array.isArray(product.deliverables) || product.deliverables.length > 0)) {
      return NextResponse.json(
        { error: "not_approvable", reason: "hosted_has_files" },
        { status: 409 }
      );
    }
    if (action === "APPROVED" && !hosted && !isDeliverableSafe(product)) {
      return NextResponse.json(
        { error: "not_approvable", reason: deliverableGateReason(product) },
        { status: 409 }
      );
    }
    if (action === "APPROVED" && !hosted && (!Array.isArray(product.deliverables) || !extrasAreSafe(product.deliverables))) {
      const failing = (product.deliverables ?? []).find((row) => deliverableGateReason(row) !== "safe");
      return NextResponse.json(
        { error: "not_approvable", reason: failing ? deliverableGateReason(failing) : "pending_scan" },
        { status: 409 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      let p: { id: string; moderationStatus: string };
      if (action === "APPROVED") {
        // The same gate again, as the write's own condition: a file replaced
        // or re-flagged after the check above makes this match nothing, and
        // the whole decision rolls back.
        // For a hosted product: still hosted, access record still present,
        // and still the status that was read, so a seller edit committed in
        // between (which reopens to PENDING) is not silently approved past.
        const reviewedKeys = reviewedExtraKeysWhere(product.deliverables.map((row) => row.fileKey));
        const approved = await tx.product.updateMany({
          where: hosted
            ? { id: productId, moderationStatus: product.moderationStatus, ...HOSTED_ACCESS_READY_WHERE }
            : { id: productId, moderationStatus: product.moderationStatus, ...SAFE_DELIVERABLE_WHERE, AND: [{ fileKey: product.fileKey }, noUnsafeExtrasWhere(), reviewedKeys] },
          data: { moderationStatus: "APPROVED" },
        });
        if (approved.count !== 1) throw new NotApprovable();
        p = { id: productId, moderationStatus: "APPROVED" };
      } else {
        p = await tx.product.update({
          where: { id: productId },
          data: { moderationStatus: action },
        });
      }
      await tx.moderationEvent.create({
        data: {
          productId,
          action,
          actor: `admin:${admin.id}`,
          reason: reason?.trim() || null,
          previousStatus: product.moderationStatus,
          newStatus: action,
          categories: checklistCategories,
        },
      });
      return p;
    });

    // Tell the seller, after the decision and its audit row are committed
    // and after the response. The email carries the stored reason; it can
    // neither change the decision nor delay the reply.
    await runAfterResponse(() =>
      notifyProductModerated({ productId, action, reason: reason?.trim() || null })
    );

    // Agent kits only (lib/agents/kit-launch): a product that is not one of
    // the eight kit slugs in the founder's own shop, a shop with sales off,
    // a file that has not passed, an earlier approval in the history, or a
    // non-production deployment sends nothing. Only that kit's own notify
    // list is mailed, after the response, and a mail failure cannot undo
    // the decision.
    if (action === "APPROVED") {
      await runAfterResponse(() => notifyAgentKitLaunch({ productId }));
    }

    return NextResponse.json({
      id: updated.id,
      moderationStatus: updated.moderationStatus,
    });
  } catch (error) {
    if (error instanceof NotApprovable) {
      return NextResponse.json({ error: "not_approvable", reason: "file_changed" }, { status: 409 });
    }
    console.error("Error recording moderation decision:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
