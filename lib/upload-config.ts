/**
 * What the upload routes accept.
 *
 * Kept out of `app/api/uploadthing/core.ts` so the policy can be tested
 * against UploadThing's own `matchFileType` without dragging NextAuth and
 * Prisma into the test process. `core.ts` answers "who may upload"; this file
 * answers "what may exist at all".
 *
 * SCOPE, stated plainly: this is attack-surface reduction, NOT malware
 * protection. Nothing here reads a single byte of any file. UploadThing
 * decides a file's type from the browser's claim, falling back to the
 * filename extension (`@uploadthing/shared`: `file.type || lookup(file.name)`),
 * so a renamed executable still passes. Real content scanning is a separate,
 * still-outstanding requirement that blocks enabling payments.
 */

/**
 * Raster image formats, enumerated one MIME type at a time.
 *
 * The `image` shorthand cannot be used here. UploadThing expands it to
 * `image/*` (`@uploadthing/shared`: `if (type === "image") return ["image/*",
 * ...]`), and `image/*` includes `image/svg+xml`. An SVG is an XML document
 * that may carry `<script>`, and storage serves uploads with
 * `content-disposition: inline` — so an accepted SVG becomes a public URL that
 * runs script in whoever opens it. Enumerating the raster types is the only
 * way to keep image uploads while refusing SVG.
 *
 * None of these formats can carry script. Every image in production today is
 * JPEG or PNG; the rest are kept because `image/*` already accepted them and
 * dropping them would break phone-camera (HEIC/HEIF) and modern-format
 * uploads. Deliberately NOT re-listed: BMP, TIFF and PSD — raster, but unused
 * and easily shipped inside a ZIP.
 *
 * The `const` type parameter keeps `"32MB"` a literal, so UploadThing's
 * `FileSize` template type still rejects a bad size at the call site.
 */
const rasterImages = <const C extends { maxFileSize: string }>(config: C) => ({
  "image/jpeg": config,
  "image/png": config,
  "image/webp": config,
  "image/gif": config,
  "image/heic": config,
  "image/heif": config,
  "image/avif": config,
});

/**
 * The seller's deliverable — the only route whose output is sold to a buyer.
 *
 * Absent on purpose:
 * - the `text` shorthand — expands to `text/*`, which includes `text/html`.
 *   HTML uploaded here would be served inline from a public URL: free
 *   phishing hosting. `text/plain` is listed on its own below; the scanner
 *   still has to prove the bytes are text.
 *   A reviewed local HTML app is not a standalone HTML upload either. It travels
 *   inside an `application/zip` whose bytes carry the `saiflow-local-html-app`
 *   marker (lib/scan/local-html-app.ts). The ZIP stays private and
 *   `content-disposition: attachment`. SaiFlow does not host or run it.
 * - `application/x-rar-compressed` — a second archive format with no
 *   legitimate need here, its own decoder CVE history, and the same
 *   executable-smuggling profile as ZIP. ZIP remains.
 * - the `image` shorthand — see `rasterImages` above.
 *
 * Archive and video ceilings are cut (512MB → 128MB / 256MB) so that a future
 * scanner can fetch and forward a file inside one serverless invocation. The
 * largest asset in production today is under 2MB.
 */

/**
 * Applied to every deliverable type.
 *
 * `acl: "private"` is the point of this stage: the object is not readable by
 * URL at all, so an upload no longer mints a permanent public link to
 * unreviewed, unscanned seller content. Reads require a short-lived signed
 * URL minted server-side.
 *
 * `contentDisposition: "attachment"` is defence in depth behind that. Should a
 * signed URL ever be opened in a browser, the file downloads instead of
 * rendering — so seller-supplied content cannot execute in the opener's tab.
 * PR #35 removed the types that made that dangerous; this removes the
 * behaviour itself.
 *
 * Requires per-request ACL override to be enabled on the UploadThing app, and
 * a paid plan. Both are in place.
 */
const PRIVATE_DELIVERABLE = {
  acl: "private",
  contentDisposition: "attachment",
} as const;

export const PRODUCT_FILE_CONFIG = {
  // Documents
  pdf: { maxFileSize: "32MB", ...PRIVATE_DELIVERABLE },
  "application/epub+zip": { maxFileSize: "32MB", ...PRIVATE_DELIVERABLE },
  // Macro-free Excel workbook. .xlsm, .xls, .xlsb and the other macro or
  // legacy spreadsheet types are absent on purpose. The scanner, not this
  // list, proves the bytes are a non-macro workbook.
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    maxFileSize: "32MB",
    ...PRIVATE_DELIVERABLE,
  },
  // Macro-free Word document. .docm, .doc and the other macro or legacy Word
  // types are absent on purpose. The scanner, not this list, proves the bytes
  // are a non-macro OOXML document.
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    maxFileSize: "32MB",
    ...PRIVATE_DELIVERABLE,
  },
  // Plain text only. Not the `text` shorthand: that would accept text/html.
  "text/plain": { maxFileSize: "32MB", ...PRIVATE_DELIVERABLE },
  // Archives — ZIP only
  "application/zip": { maxFileSize: "128MB", ...PRIVATE_DELIVERABLE },
  // Audio
  audio: { maxFileSize: "128MB", ...PRIVATE_DELIVERABLE },
  // Video. Reduced 256MB -> 128MB in Stage C so that every accepted
  // deliverable fits within MAX_SCANNABLE_BYTES: the scanner moves each file
  // twice (storage -> here -> provider), and anything it cannot finish is
  // recorded SCAN_ERROR and can never be sold. A ceiling above the scannable
  // limit would mean accepting uploads that are unsellable by construction.
  video: { maxFileSize: "128MB", ...PRIVATE_DELIVERABLE },
  // Images — raster only, never SVG
  ...rasterImages({ maxFileSize: "32MB", ...PRIVATE_DELIVERABLE }),
} as const;

/**
 * Listing artwork. Deliberately left `public-read` — a thumbnail exists to be
 * shown on a public product page, and signing it would break image
 * optimisation for no security gain. Raster-only still applies, which is what
 * makes leaving it public acceptable.
 */
export const PRODUCT_THUMBNAIL_CONFIG = {
  ...rasterImages({ maxFileSize: "16MB", maxFileCount: 1 }),
} as const;

/**
 * Shop branding. Same rule, and not an afterthought: these routes are open to
 * any signed-in user, so leaving `image/*` here would have left the SVG hole
 * fully open no matter what the product route allowed.
 */
export const SHOP_LOGO_CONFIG = {
  ...rasterImages({ maxFileSize: "4MB", maxFileCount: 1 }),
} as const;

export const SHOP_COVER_CONFIG = {
  ...rasterImages({ maxFileSize: "8MB", maxFileCount: 1 }),
} as const;

/**
 * A store owner's payment gateway document (ID, CR or freelance document,
 * IBAN certificate, VAT certificate, proof of address).
 *
 * PRIVATE, like a deliverable, and stricter: PDF, JPEG or PNG only, one file
 * per upload, 8MB. The browser's claimed type is a filter only; the scanner
 * proves the bytes are a PDF, JPEG or PNG (lib/payment-documents
 * `isAllowedPaymentDocumentPolicy`) or marks the file UNSAFE. These objects
 * are never attached to a product and never sold.
 */
export const PAYMENT_DOCUMENT_CONFIG = {
  pdf: { maxFileSize: "8MB", maxFileCount: 1, ...PRIVATE_DELIVERABLE },
  "image/jpeg": { maxFileSize: "8MB", maxFileCount: 1, ...PRIVATE_DELIVERABLE },
  "image/png": { maxFileSize: "8MB", maxFileCount: 1, ...PRIVATE_DELIVERABLE },
} as const;
