/**
 * Opening one payment document: the shared path for the store owner and the
 * founder admin.
 *
 * The caller has already decided WHO is asking (the owner check in
 * lib/payment-documents, or the admin check). This function then:
 *
 * 1. finds the file row, scoped to `shopId` when the caller is an owner, so
 *    one store can never open another store's document by guessing an id;
 * 2. requires the stored object to be a PAYMENT_DOCUMENT upload of that same
 *    store, and its scan verdict to be SAFE (the same gate product downloads
 *    use: unscanned or failed files are not handed out);
 * 3. writes the access log row (who, which store, which document, when)
 *    BEFORE minting the link, so an opened document always has a log entry;
 * 4. mints a short-lived signed link (lib/storage/provider).
 *
 * The response carries only the link, as a redirect. Nothing is emailed and
 * nothing a document contains, nor its name, is logged.
 */
import { prisma } from "@/lib/prisma";
import { createDeliveryUrl } from "@/lib/storage/provider";
import { DOCUMENT_LINK_TTL_SECONDS } from "@/lib/payment-documents";

export type OpenDocumentResult =
  | { ok: true; url: string }
  | { ok: false; status: 404 | 409 | 503 };

export async function openPaymentDocument(params: {
  fileId: string;
  /** The owner's store. Omitted only for the founder admin. */
  shopId?: string;
  actorRole: "OWNER" | "ADMIN";
  actorEmail: string;
}): Promise<OpenDocumentResult> {
  const { fileId, shopId, actorRole, actorEmail } = params;
  if (typeof fileId !== "string" || fileId.length === 0 || fileId.length > 64) return { ok: false, status: 404 };
  if (actorRole === "OWNER" && !shopId) return { ok: false, status: 404 };

  const file = await prisma.paymentDocumentFile.findFirst({
    where: shopId ? { id: fileId, shopId } : { id: fileId },
    select: { id: true, shopId: true, kind: true, fileKey: true },
  });
  // Another store's file and a missing file look the same.
  if (!file || (shopId && file.shopId !== shopId)) return { ok: false, status: 404 };

  const asset = await prisma.fileAsset.findUnique({
    where: { key: file.fileKey },
    select: { shopId: true, route: true, scanStatus: true },
  });
  if (!asset || asset.shopId !== file.shopId || asset.route !== "PAYMENT_DOCUMENT") {
    return { ok: false, status: 404 };
  }
  // Not yet checked, or failed the check: not handed to anyone.
  if (asset.scanStatus !== "SAFE") return { ok: false, status: 409 };

  await prisma.paymentDocumentAccessLog.create({
    data: {
      shopId: file.shopId,
      fileId: file.id,
      kind: file.kind,
      actorRole,
      actorEmail: actorEmail.toLowerCase(),
    },
  });

  const delivery = await createDeliveryUrl(file.fileKey, { ttlSeconds: DOCUMENT_LINK_TTL_SECONDS });
  if (!delivery.ok) return { ok: false, status: 503 };

  // Ids and role only.
  console.log("[payment-documents] opened", { shop: file.shopId, file: file.id, kind: file.kind, by: actorRole });
  return { ok: true, url: delivery.url };
}
