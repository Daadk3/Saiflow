import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import type { PaymentDocumentKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authOptions } from "../../../auth/authOptions";
import { rateLimiters, getClientIp } from "@/lib/rate-limit";
import { scheduleScan } from "@/lib/scan/schedule";
import {
  NATIONAL_ADDRESS_MAX,
  NO_STORE_HEADERS,
  REQUIRED_PAYMENT_DOCUMENT_KINDS,
  WEBSITE_OR_SOCIAL_MAX,
  applicationView,
  isPaymentDocumentKind,
  loadApplication,
  normalizeTextAnswer,
  paymentDocumentsOwnerAccess,
} from "@/lib/payment-documents";

/**
 * A store's payment gateway documents, for the store's OWNER only.
 *
 * GET  — the owner's answer, text fields and each document's check state.
 * PUT  — save the answer:
 *          { hasSaudiDocuments: false }  → saved; no file is asked for.
 *          { hasSaudiDocuments: true, websiteOrSocial, nationalAddress,
 *            files: { KIND: uploadKey, ... } } → saved as submitted.
 *
 * Who: lib/payment-documents `paymentDocumentsOwnerAccess`. Signed out is
 * 401; another store's seller, a non-owner member and the founder admin are
 * 403 (the admin reviews through /api/admin/payment-documents).
 *
 * Every upload key must be a PAYMENT_DOCUMENT upload made by this owner for
 * this store; a key from another store, another route or another person is
 * refused. Nothing is emailed. Logs carry ids and kinds only.
 */

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

async function ownerFor(slug: string) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ?? null;
  const access = await paymentDocumentsOwnerAccess(slug, email);
  if (!access.ok) {
    const error = access.status === 401 ? "Unauthorized" : access.status === 404 ? "Shop not found" : "Access denied";
    return json({ error }, access.status);
  }
  return access;
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!rateLimiters.api(getClientIp(req)).success) return json({ error: "Too many requests" }, 429);
    const { slug } = await params;
    const owner = await ownerFor(slug);
    if (owner instanceof NextResponse) return owner;

    const view = applicationView(await loadApplication(owner.shopId));
    return json({ shopId: owner.shopId, shopName: owner.shopName, ...view });
  } catch (error) {
    console.error("Error loading payment documents:", error instanceof Error ? error.name : "Error");
    return json({ error: "Something went wrong" }, 500);
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!rateLimiters.paymentDocuments(getClientIp(req)).success) return json({ error: "Too many requests" }, 429);
    const { slug } = await params;
    const owner = await ownerFor(slug);
    if (owner instanceof NextResponse) return owner;

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
      body = parsed as Record<string, unknown>;
    } catch {
      return json({ error: "invalid_body" }, 400);
    }
    if (typeof body.hasSaudiDocuments !== "boolean") return json({ error: "invalid_answer" }, 400);

    const existing = await prisma.paymentDocumentApplication.findUnique({
      where: { shopId: owner.shopId },
      select: { id: true, shopId: true, status: true },
    });

    /* ---------------- "No Saudi documents": save the answer only ---------------- */
    if (body.hasSaudiDocuments === false) {
      // Submitted documents are not hidden behind a later "no".
      if (existing?.status === "SUBMITTED") return json({ error: "already_submitted" }, 409);
      await prisma.paymentDocumentApplication.upsert({
        where: { shopId: owner.shopId },
        create: {
          shopId: owner.shopId,
          hasSaudiDocuments: false,
          status: "NO_SAUDI_DOCUMENTS",
          updatedById: owner.userId,
        },
        update: { hasSaudiDocuments: false, status: "NO_SAUDI_DOCUMENTS", updatedById: owner.userId },
        select: { id: true },
      });
      console.log("[payment-documents] answered_no", { shop: owner.shopId });
      return json(applicationView(await loadApplication(owner.shopId)));
    }

    /* ---------------- "Yes": the form ---------------- */
    const websiteOrSocial = normalizeTextAnswer(body.websiteOrSocial, WEBSITE_OR_SOCIAL_MAX);
    if (websiteOrSocial === null) return json({ error: "invalid_website" }, 400);
    const nationalAddress = normalizeTextAnswer(body.nationalAddress, NATIONAL_ADDRESS_MAX);
    if (nationalAddress === null) return json({ error: "invalid_address" }, 400);

    const rawFiles = body.files === undefined ? {} : body.files;
    if (rawFiles === null || typeof rawFiles !== "object" || Array.isArray(rawFiles)) {
      return json({ error: "invalid_files" }, 400);
    }
    const incoming = new Map<PaymentDocumentKind, string>();
    for (const [kind, key] of Object.entries(rawFiles as Record<string, unknown>)) {
      if (!isPaymentDocumentKind(kind)) return json({ error: "invalid_files" }, 400);
      if (key === null || key === undefined || key === "") continue;
      if (typeof key !== "string" || !KEY_PATTERN.test(key)) return json({ error: "invalid_files" }, 400);
      incoming.set(kind, key);
    }
    if (new Set(incoming.values()).size !== incoming.size) return json({ error: "invalid_files" }, 400);

    // Files already on record for this store stay unless replaced.
    const current = existing
      ? await prisma.paymentDocumentFile.findMany({
          where: { applicationId: existing.id, shopId: owner.shopId },
          select: { kind: true, fileKey: true },
        })
      : [];
    const currentByKind = new Map(current.map((row) => [row.kind, row.fileKey]));
    // A saved file that failed the scan does not count: it must be replaced.
    const failed = current.length
      ? new Set(
          (
            await prisma.fileAsset.findMany({
              where: { key: { in: current.map((row) => row.fileKey) }, shopId: owner.shopId, scanStatus: "UNSAFE" },
              select: { key: true },
            })
          ).map((asset) => asset.key)
        )
      : new Set<string>();
    const missing = REQUIRED_PAYMENT_DOCUMENT_KINDS.filter((kind) => {
      if (incoming.has(kind)) return false;
      const key = currentByKind.get(kind);
      return !key || failed.has(key);
    });
    if (missing.length > 0) return json({ error: "missing_files", missing }, 400);

    // Only keys that are new for their slot need checking; an unchanged key
    // was checked when it was first saved.
    const changed = [...incoming].filter(([kind, key]) => currentByKind.get(kind) !== key);
    if (changed.length > 0) {
      const keys = changed.map(([, key]) => key);
      const assets = await prisma.fileAsset.findMany({
        where: { key: { in: keys } },
        select: { key: true, shopId: true, route: true, uploadedById: true },
      });
      const byKey = new Map(assets.map((asset) => [asset.key, asset]));
      for (const key of keys) {
        const asset = byKey.get(key);
        if (
          !asset ||
          asset.route !== "PAYMENT_DOCUMENT" ||
          asset.shopId !== owner.shopId ||
          asset.uploadedById !== owner.userId
        ) {
          return json({ error: "invalid_files" }, 400);
        }
      }
      // A key already saved for a different slot or store is not reused.
      const taken = await prisma.paymentDocumentFile.findMany({
        where: { fileKey: { in: keys } },
        select: { fileKey: true },
      });
      if (taken.length > 0) return json({ error: "invalid_files" }, 400);
    }

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const application = await tx.paymentDocumentApplication.upsert({
        where: { shopId: owner.shopId },
        create: {
          shopId: owner.shopId,
          hasSaudiDocuments: true,
          status: "SUBMITTED",
          websiteOrSocial,
          nationalAddress,
          updatedById: owner.userId,
          submittedAt: now,
        },
        update: {
          hasSaudiDocuments: true,
          status: "SUBMITTED",
          websiteOrSocial,
          nationalAddress,
          updatedById: owner.userId,
          submittedAt: now,
        },
        select: { id: true },
      });
      for (const [kind, fileKey] of changed) {
        await tx.paymentDocumentFile.upsert({
          where: { applicationId_kind: { applicationId: application.id, kind } },
          create: { applicationId: application.id, shopId: owner.shopId, kind, fileKey },
          update: { fileKey },
          select: { id: true },
        });
      }
    });

    // Scanned exactly like a product file, after the commit. The 5-minute
    // sweeper picks up anything this misses.
    for (const [, key] of changed) scheduleScan(key);

    console.log("[payment-documents] submitted", {
      shop: owner.shopId,
      kinds: changed.map(([kind]) => kind),
    });
    return json(applicationView(await loadApplication(owner.shopId)));
  } catch (error) {
    console.error("Error saving payment documents:", error instanceof Error ? error.name : "Error");
    return json({ error: "Something went wrong" }, 500);
  }
}
