"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { formatDate } from "@/lib/formatDate";
import { ListingStandards } from "@/components/ListingStandards";
import { ProductCoverImage } from "@/components/ProductCoverImage";
import { UploadButton } from "@/lib/uploadthing";
import { useUploadContent } from "@/components/upload/useUploadContent";
import { PRODUCT_CATEGORIES, CATEGORY_LABEL_KEYS } from "@/lib/categories";
// Pinned origin, never window.location — this page renders identically on a
// Vercel Preview, whose host dies with the deployment. See lib/site-url.
import { productUrl } from "@/lib/site-url";
import { productLinkStatus, productLinkStatusKey } from "@/lib/product-link-status";
import CopyLinkButton from "@/components/CopyLinkButton";
import { PriceBreakdown } from "@/components/PriceBreakdown";
import { ProductListingFields } from "@/components/ProductListingFields";
import { emptyListingForm, listingFormFromProduct, listingFormToBody, type ListingFormValue } from "@/lib/product-landing";
// TYPE ONLY — lib/creator-file-status builds a Prisma clause at load and
// must not enter this bundle. The server sends the derived string.
import type { CreatorFileStatus } from "@/lib/creator-file-status";
import { FileScanState, type FileScanStateView } from "@/components/FileScanState";
// Live refresh of the file check only; see lib/scan-status-polling.
import { isScanInProgress } from "@/lib/scan-status-polling";
import { useScanStatusPolling } from "@/lib/use-scan-status-polling";
import { DashboardSkeleton } from "@/components/ui/DashboardSkeleton";
import { HostedAccessFields } from "@/components/HostedAccessFields";
import { OutsideSellerNotice } from "@/components/OutsideSellerNotice";
import { ProductDescriptionPreview } from "@/components/ProductDescriptionPreview";

interface Product {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  category: string | null;
  fileUrl: string | null;
  deliverables?: { id: string; name: string; fileUrl: string }[];
  /** From GET /api/products/[id], which returns the whole row. */
  moderationStatus?: "PENDING" | "APPROVED" | "REJECTED";
  /** Why it was rejected, while it is; null when no reason was recorded. */
  rejectionReason?: string | null;
  /** When it was rejected, while it is. Who decided is never sent to a seller. */
  rejectedAt?: string | null;
  /**
   * Server-derived, and supplied ONLY by GET /api/shops/[slug] — the product
   * endpoint returns raw columns, not this verdict. Held in state from the
   * shop payload rather than added to the product route, so no API changes.
   */
  fileSafety?: CreatorFileStatus;
  fileState?: FileScanStateView | null;
  thumbnailUrl: string | null;
  /** FILE, or HOSTED_ACCESS for access to something the seller hosts. Fixed at creation. */
  deliveryType?: "FILE" | "HOSTED_ACCESS";
  /** The private access details: members only, from GET /api/products/[id]. */
  hostedAccess?: { accessUrl: string; instructions: string | null } | null;
  shop: {
    id: string;
    name: string;
    slug: string;
  };
}

export default function EditProductPage() {
  const t = useTranslations();
  const tModeration = useTranslations("moderation");
  const thumbnailUploadContent = useUploadContent("productThumbnail");
  const fileUploadContent = useUploadContent("productFile");
  const locale = useLocale();
  const tLink = useTranslations("productLink");
  const [product, setProduct] = useState<Product | null>(null);
  const [salesEnabled, setSalesEnabled] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [listing, setListing] = useState<ListingFormValue>(emptyListingForm());
  const [category, setCategory] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [extraFiles, setExtraFiles] = useState<{ url: string; name: string }[]>([]);
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [fileSafety, setFileSafety] = useState<CreatorFileStatus>(null);
  const [fileState, setFileState] = useState<FileScanStateView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [accessUrl, setAccessUrl] = useState("");
  const [accessInstructions, setAccessInstructions] = useState("");
  const [hostedCertified, setHostedCertified] = useState(false);
  const hosted = product?.deliveryType === "HOSTED_ACCESS";
  const accessChanged =
    hosted &&
    (accessUrl !== (product?.hostedAccess?.accessUrl ?? "") ||
      accessInstructions !== (product?.hostedAccess?.instructions ?? ""));
  const deliverableReady = hosted ? accessUrl.trim() !== "" && (!accessChanged || hostedCertified) : Boolean(fileUrl);

  // Built from the shared taxonomy — see lib/categories.ts
  const categories = [
    { value: "", label: t("dashboard.product.categorySelectOption") },
    ...PRODUCT_CATEGORIES.map((c) => ({
      value: c as string,
      label: t(CATEGORY_LABEL_KEYS[c]),
    })),
  ];

  const router = useRouter();
  const params = useParams();
  const slug = params.slug as string;
  const productSlug = params.productSlug as string;
  const { status } = useSession();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
      return;
    }

    if (status === "authenticated" && slug && productSlug) {
      fetchProduct();
    }
  }, [status, slug, productSlug, router]);

  // Live refresh of the file check, only while its badge is on screen (the
  // saved file is the one shown) and the check is still running.
  const scanInProgress =
    product !== null && fileUrl === product.fileUrl && isScanInProgress(fileState);
  useScanStatusPolling(scanInProgress, refreshFileState);

  async function fetchProduct() {
    try {
      // First get the shop to find the product
      const shopRes = await fetch(`/api/shops/${slug}`);
      const shopData = await shopRes.json();
      
      if (!shopRes.ok) {
        setError(t("dashboard.shop.shopNotFound"));
        setLoading(false);
        return;
      }

      // Find the product in the shop's products
      const foundProduct = shopData.products?.find(
        (p: Product) => p.slug === productSlug
      );

      if (!foundProduct) {
        setError(t("dashboard.product.edit.productNotFound"));
        setLoading(false);
        return;
      }

      // The coarse file-safety verdict exists only on the shop payload, which
      // is already loaded here. Taking it now is why this feature needs no
      // change to GET /api/products/[id] and no new field anywhere.
      setFileSafety(foundProduct.fileSafety ?? null);
      setFileState(foundProduct.fileState ?? null);
      setSalesEnabled(shopData.salesEnabled === true);

      // Fetch full product details
      const productRes = await fetch(`/api/products/${foundProduct.id}`);
      const productData = await productRes.json();

      if (!productRes.ok) {
        setError(productData.error || t("dashboard.product.edit.failedToLoad"));
        setLoading(false);
        return;
      }

      setProduct(productData);
      setName(productData.name);
      setDescription(productData.description || "");
      setPrice(String(productData.price));
      setListing(listingFormFromProduct(productData));
      setCategory(productData.category || "");
      setFileUrl(productData.fileUrl || "");
      setExtraFiles(
        (productData.deliverables ?? []).map((file: { fileUrl: string; name: string }) => ({
          url: file.fileUrl,
          name: file.name,
        }))
      );
      setThumbnailUrl(productData.thumbnailUrl || "");
      setAccessUrl(productData.hostedAccess?.accessUrl || "");
      setAccessInstructions(productData.hostedAccess?.instructions || "");
      if (productData.fileUrl) {
        setFileName(t("dashboard.product.edit.currentFileName"));
      }
    } catch {
      setError(t("dashboard.shop.somethingWrong"));
    } finally {
      setLoading(false);
    }
  }

  /**
   * Live refresh of the file check only (see lib/scan-status-polling).
   *
   * Reads the shop payload, the one place the derived state exists, and
   * updates the two file fields. Deliberately NOT fetchProduct: that reloads
   * the form from the server and would overwrite whatever the seller is
   * typing. Silent on failure; the poller retries and stops on its own.
   */
  async function refreshFileState() {
    if (!product) return;
    const res = await fetch(`/api/shops/${slug}`);
    if (!res.ok) return;
    const shopData = await res.json();
    const found = shopData.products?.find((p: Product) => p.id === product.id);
    if (!found) return;
    setFileSafety(found.fileSafety ?? null);
    setFileState(found.fileState ?? null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!product) return;

    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await fetch(`/api/products/${product.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(hosted
            ? {
                name,
                description,
                price: parseFloat(price),
                category: category || null,
                thumbnailUrl: thumbnailUrl || null,
                accessUrl,
                accessInstructions,
                hostedAccessCertified: hostedCertified,
              }
            : {
                name,
                description,
                price: parseFloat(price),
                category: category || null,
                fileUrl: fileUrl || null,
                fileUrls: extraFiles.map((file) => file.url),
                thumbnailUrl: thumbnailUrl || null,
              }),
          ...listingFormToBody(listing),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(
          data.code === "file_required"
            ? t("dashboard.product.fileRequired")
            : (locale.startsWith("ar") && data.errorAr) || data.error || t("dashboard.shop.somethingWrong")
        );
        return;
      }

      setSuccess(t("dashboard.product.edit.successMessage"));

      // Redirect after a short delay
      setTimeout(() => {
        router.push(`/dashboard/shop/${slug}`);
      }, 1500);
    } catch {
      setError(t("dashboard.shop.somethingWrong"));
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading" || loading) {
    return <DashboardSkeleton label={t("dashboard.product.edit.loading")} variant="form" />;
  }

  if (error && !product) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] p-8">
        <div className="max-w-2xl mx-auto">
          <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-6">
            <h1 className="text-2xl font-bold text-red-400 mb-2">{t("dashboard.shop.errorTitle")}</h1>
            <p className="text-red-300 mb-4">{error}</p>
            <Link
              href={`/dashboard/shop/${slug}`}
              className="inline-flex items-center gap-2 text-teal-400 hover:text-teal-300 transition-colors"
            >
              <svg className="w-5 h-5 rtl:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
              {t.rich("dashboard.shop.edit.backToShop", {
                shopName: t("dashboard.shop.edit.shopFallback"),
                name: (chunks) => <bdi>{chunks}</bdi>,
              })}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0a0a0a] flex flex-col">
      {/* Background Effects */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-[500px] h-[500px] bg-teal-500/10 rounded-full blur-[120px]" />
        <div className="absolute bottom-0 right-1/4 w-[400px] h-[400px] bg-cyan-500/10 rounded-full blur-[100px]" />
      </div>

      {/* Header */}
      <header className="relative z-10 border-b border-gray-800/50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <Link href="/" className="flex items-center gap-3">
              <Image
                src="/mascot.png"
                alt={t("dashboard.createShop.mascotAlt")}
                width={48}
                height={48}
                className="h-12 w-auto object-contain"
                priority
              />
              <span className="text-xl font-bold text-white">Saiflow</span>
            </Link>

            <Link
              href={`/dashboard/shop/${slug}`}
              className="flex items-center gap-2 text-gray-400 hover:text-teal-400 transition-colors group"
            >
              <svg
                className="w-5 h-5 transition-transform group-hover:-translate-x-1 rtl:rotate-180 rtl:group-hover:translate-x-1"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
              <span>
                {t.rich("dashboard.shop.edit.backToShop", {
                  shopName: product?.shop?.name || t("dashboard.shop.edit.shopFallback"),
                  name: (chunks) => <bdi>{chunks}</bdi>,
                })}
              </span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-2xl">
          {/* Card */}
          <div className="bg-[#111111] rounded-2xl border border-gray-800/50 shadow-2xl shadow-black/50 p-8">
            {/* Header */}
            <div className="text-center mb-8">
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-xl bg-teal-500/10 mb-4">
                <svg className="w-7 h-7 text-teal-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
              </div>
              <h1 className="text-2xl font-bold text-white">{t("dashboard.product.edit.heading")}</h1>
              <p className="mt-2 text-gray-500">{t("dashboard.product.edit.subtitle")}</p>
            </div>

            {/* Why it was rejected, before the seller starts editing. */}
            {product?.moderationStatus === "REJECTED" && (
              <div className="mb-6">
                <div className="mt-2 rounded-lg border border-red-500/20 bg-red-500/[0.05] p-3">
                  <p className="text-xs font-medium text-red-300">{tModeration("rejectionReasonLabel")}</p>
                  <p dir="auto" className="mt-1 whitespace-pre-line text-sm text-gray-200 [unicode-bidi:plaintext]">
                    {product.rejectionReason ?? tModeration("noReasonRecorded")}
                  </p>
                  {product.rejectedAt && (
                    <p className="mt-1 text-xs text-gray-500">
                      {tModeration("decidedBy", { date: formatDate(product.rejectedAt, locale) })}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-gray-500">{tModeration("fixAndResubmit")}</p>
                </div>
              </div>
            )}

            <OutsideSellerNotice />

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Thumbnail Upload */}
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.thumbnailLabel")}
                </label>
                <p className="text-xs text-gray-500 mb-3">
                  {t("dashboard.product.edit.thumbnailHelp")}
                </p>

                {thumbnailUrl ? (
                  <div className="relative">
                    <div className="overflow-hidden rounded-xl border border-gray-800">
                      <ProductCoverImage
                        src={thumbnailUrl}
                        // The seller's just-uploaded picture, loaded straight from storage:
                        // the optimizer can fetch a brand-new upload before it is available
                        // and show nothing, which looked like a failed upload.
                        unoptimized
                        alt={t("dashboard.product.thumbnailAlt")}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setThumbnailUrl("")}
                      aria-label={t("upload.removeImage")}
                      className="absolute -top-2 -end-2 z-10 w-6 h-6 bg-red-500 hover:bg-red-400 rounded-full flex items-center justify-center transition-colors"
                    >
                      <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <div className="border-2 border-dashed border-gray-800 rounded-xl p-6 text-center hover:border-teal-500/50 transition-colors">
                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gray-800/50 mb-3">
                      <svg className="w-6 h-6 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    </div>
                    <p className="text-gray-400 text-sm mb-2">{t("dashboard.product.thumbnailUploadCta")}</p>
                    {/* Uploads are authorised per shop, so the control only
                        appears once the product (and its shop) has loaded. */}
                    {product?.shop.id && (
                      <UploadButton
                        endpoint="productThumbnail"
                        content={thumbnailUploadContent}
                        input={{ shopId: product.shop.id }}
                        onClientUploadComplete={(res) => {
                          if (res?.[0]) {
                            // Use ufsUrl for v7+ or fall back to url
                            setThumbnailUrl(res[0].ufsUrl || res[0].url);
                          }
                        }}
                        onUploadError={(error: Error) => {
                          setError(t("dashboard.product.thumbnailUploadFailed", { message: error.message }));
                        }}
                        appearance={{
                          button: "bg-gray-700 hover:bg-gray-600 text-white font-medium px-4 py-2 rounded-lg transition-colors text-sm ut-uploading:bg-gray-700/50",
                          allowedContent: "text-gray-500 text-xs mt-2",
                        }}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Product Name */}
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.productNameLabel")} <span className="text-teal-400">*</span>
                </label>
                <input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder={t("dashboard.product.productNamePlaceholder")}
                  className="w-full px-4 py-3 bg-[#0a0a0a] border border-gray-800 rounded-xl text-white placeholder-gray-600 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500 transition-colors"
                />
              </div>

              {/* Description */}
              <div>
                <label htmlFor="description" className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.descriptionLabel")}
                </label>
                <textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  placeholder={t("dashboard.product.descriptionPlaceholder")}
                  className="w-full px-4 py-3 bg-[#0a0a0a] border border-gray-800 rounded-xl text-white placeholder-gray-600 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500 transition-colors resize-none"
                />
                <ProductDescriptionPreview
                  text={description}
                  heading={t("dashboard.product.descriptionPreviewHeading")}
                  empty={t("dashboard.product.descriptionPreviewEmpty")}
                  hint={t("dashboard.product.descriptionMarkdownHint")}
                />
              </div>

              {/* Price */}
              <div>
                <label htmlFor="price" className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.priceLabel")} <span className="text-teal-400">*</span>
                </label>
                <div className="relative">
                  <span className="absolute start-4 top-1/2 -translate-y-1/2 text-gray-500">{t("dashboard.product.currencySymbol")}</span>
                  <input
                    id="price"
                    type="number"
                    inputMode="decimal"
                    dir="ltr"
                    step="0.01"
                    min="0"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    // A focused number input changes by one `step` per wheel
                    // tick, so scrolling the page silently rewrites the price —
                    // 12.00 became 11.82 on a real product this way. The
                    // `no-spinner` styling hides the arrows but not this
                    // behaviour, so there is no visual cue that it happened.
                    // Dropping focus on wheel stops the browser applying the
                    // change. preventDefault is not an option: React attaches
                    // wheel listeners passively.
                    onWheel={(e) => e.currentTarget.blur()}
                    required
                    placeholder="9.99"
                    className="no-spinner w-full ps-14 pe-4 py-3 bg-[#0a0a0a] border border-gray-800 rounded-xl text-white placeholder-gray-600 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500 transition-colors"
                  />
                </div>
                <p className="mt-1 text-xs text-gray-500">{t("dashboard.product.priceHelp")}</p>
                {/* What this price means for the seller, live, from lib/pricing:
                    the buyer's price, SaiFlow's commission, the seller's share.
                    The server snapshots the same split when an order is fulfilled. */}
                <PriceBreakdown price={price} />
              </div>

              <ProductListingFields price={price} value={listing} onChange={setListing} />

              {/* Category */}
              <div>
                <label htmlFor="category" className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.categoryLabel")}
                </label>
                <select
                  id="category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-4 py-3 bg-[#0a0a0a] border border-gray-800 rounded-xl text-white focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500 transition-colors"
                >
                  {categories.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-gray-500">
                  {t("dashboard.product.categoryHelp")}
                </p>
              </div>

              {/* Permanent public link.
                  Between Category and Product File on purpose: it belongs with
                  the product's identity rather than its contents, and a creator
                  setting up a listing meets the address before uploading —
                  which is when they are most likely to want it.
                  Rendered for every product, in every state. The URL is
                  reserved from creation; whether it currently SERVES is a
                  separate question, answered by the sentence below and decided
                  server-side. */}
              {product && (
                <div className="rounded-xl border border-gray-800 bg-[#0a0a0a] p-4">
                  <p className="block text-sm font-medium text-gray-300 mb-2">
                    {tLink("label")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Read-only by construction — a <p>, not an <input>.
                        The slug is frozen at creation (B-1) and there is
                        deliberately no edit path: an address that can be
                        edited is not a permanent one. `select-all` makes one
                        click select the whole URL; `break-all` keeps a long
                        one from overflowing on a phone; dir="ltr" stops it
                        reordering visually under Arabic RTL. */}
                    <p
                      dir="ltr"
                      className="flex-1 min-w-0 break-all select-all font-mono text-xs text-gray-400 bg-[#111] border border-gray-800 rounded-lg px-3 py-2"
                    >
                      {productUrl(product.shop.slug, product.slug)}
                    </p>
                    <CopyLinkButton
                      url={productUrl(product.shop.slug, product.slug)}
                      label={tLink("copy")}
                      copiedLabel={tLink("copied")}
                      ariaLabel={tLink("copyAria")}
                    />
                  </div>
                  <p className="mt-2 text-xs text-gray-500 leading-relaxed">
                    {tLink(
                      productLinkStatusKey(
                        productLinkStatus({
                          moderationStatus: product.moderationStatus,
                          fileSafety,
                          salesEnabled,
                        }),
                      ),
                    )}
                  </p>
                </div>
              )}

              {/* Hosted access (e.g. an AI agent): no file. Changing the link
                  or instructions sends an approved product back to review. */}
              {hosted && (
                <>
                  <HostedAccessFields
                    accessUrl={accessUrl}
                    onAccessUrl={setAccessUrl}
                    instructions={accessInstructions}
                    onInstructions={setAccessInstructions}
                    certified={hostedCertified}
                    onCertified={setHostedCertified}
                  />
                  {accessChanged && product?.moderationStatus === "APPROVED" && (
                    <p className="text-xs text-amber-300">{t("hostedAccess.seller.changeReopensReview")}</p>
                  )}
                </>
              )}

              {/* File Upload */}
              {!hosted && (
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.productFileLabel")}
                </label>
                <p className="text-xs text-gray-500 mb-3">
                  {t("dashboard.product.edit.productFileHelp")}
                </p>
                <div className="flex flex-wrap gap-2 mb-3">
                  <span className="px-2 py-1 text-xs bg-gray-800 text-gray-400 rounded">PDF</span>
                  <span className="px-2 py-1 text-xs bg-gray-800 text-gray-400 rounded">ZIP</span>
                  <span className="px-2 py-1 text-xs bg-gray-800 text-gray-400 rounded">EPUB</span>
                  <span className="px-2 py-1 text-xs bg-purple-500/20 text-purple-400 rounded">MP3</span>
                  <span className="px-2 py-1 text-xs bg-purple-500/20 text-purple-400 rounded">WAV</span>
                  <span className="px-2 py-1 text-xs bg-red-500/20 text-red-400 rounded">MP4</span>
                  <span className="px-2 py-1 text-xs bg-red-500/20 text-red-400 rounded">MOV</span>
                  <span className="px-2 py-1 text-xs bg-blue-500/20 text-blue-400 rounded">PNG</span>
                  <span className="px-2 py-1 text-xs bg-blue-500/20 text-blue-400 rounded">JPG</span>
                </div>
                
                {fileUrl ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 p-4 bg-teal-500/10 border border-teal-500/20 rounded-xl">
                      <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-teal-500/20 flex items-center justify-center">
                        <svg className="w-5 h-5 text-teal-400" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-teal-400 font-medium truncate">
                          <bdi>{fileName || t("dashboard.product.fileUploadedBadge")}</bdi>
                        </p>
                        <p className="text-xs text-gray-500">{t("dashboard.product.fileReadyBadge")}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => { setFileUrl(""); setFileName(""); }}
                        aria-label={t("upload.removeFile")}
                        className="flex-shrink-0 text-gray-400 hover:text-red-400 transition-colors"
                        title={t("dashboard.product.edit.removeFileTitle")}
                      >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                    {/* Test download. Routed through SaiFlow instead of
                        linking the file: deliverables are private, so the
                        server re-checks shop membership and redirects to a
                        signed URL that expires in a minute.

                        Shown only while the form still holds the SAVED file.
                        A freshly uploaded file that has not been saved yet is
                        not on the product row, so there is nothing for the
                        server to authorise — and it would otherwise link to
                        the file this one replaces. */}
                    <div className="flex items-center gap-2">
                      {product && fileUrl === product.fileUrl && (
                        <div className="mt-3">
                          <FileScanState productId={product.id} value={fileState} onRetried={fetchProduct} />
                        </div>
                      )}
                      {product && fileUrl === product.fileUrl && (
                        <a
                          href={`/api/products/${product.id}/inspect`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-gray-500 hover:text-teal-400 underline"
                        >
                          {t("dashboard.product.edit.testDownloadLink")}
                        </a>
                      )}
                      <span className="text-xs text-gray-600">•</span>
                      <span className="text-xs text-gray-600">
                        {t("dashboard.product.edit.downloadTroubleshoot")}
                      </span>
                    </div>
                    {/* The server sends an approved product back to review
                        when its file changes; say so before the seller does it. */}
                    {product?.moderationStatus === "APPROVED" && (
                      <p className="mt-2 text-xs text-amber-300">{t("dashboard.product.replaceFileReview")}</p>
                    )}
                  </div>
                ) : (
                  <div className="relative">
                    <div className="border-2 border-dashed border-gray-800 rounded-xl p-8 text-center hover:border-teal-500/50 transition-colors">
                      <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gray-800/50 mb-4">
                        <svg className="w-6 h-6 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                        </svg>
                      </div>
                      <p className="text-gray-400 mb-2">{t("dashboard.product.dragDropInstruction")}</p>
                      {product?.shop.id && (
                        <UploadButton
                          endpoint="productFile"
                          content={fileUploadContent}
                          input={{ shopId: product.shop.id }}
                          onClientUploadComplete={(res) => {
                            if (res?.[0]) {
                              setFileUrl(res[0].ufsUrl || res[0].url);
                              setFileName(res[0].name);
                            }
                          }}
                          onUploadError={(error: Error) => {
                            setError(t("dashboard.product.fileUploadFailed", { message: error.message }));
                          }}
                          appearance={{
                            button: "bg-teal-500 hover:bg-teal-400 text-white font-medium px-6 py-2 rounded-lg transition-colors ut-uploading:bg-teal-500/50",
                            allowedContent: "text-gray-500 text-xs mt-2",
                          }}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Error Message */}
              {error && (
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl">
                  <p className="text-red-400 text-sm">{error}</p>
                </div>
              )}

              {/* Success Message */}
              {success && (
                <div className="p-4 bg-teal-500/10 border border-teal-500/20 rounded-xl">
                  <p className="text-teal-400 text-sm">{success}</p>
                </div>
              )}

              {!hosted && fileUrl && (
                <div className="space-y-3">
                  <p className="text-sm font-medium text-gray-300">{t("dashboard.product.extraFilesLabel")}</p>
                  <p className="text-xs text-gray-500">{t("dashboard.product.extraFilesHelp")}</p>
                  {extraFiles.map((file) => (
                    <div key={file.url} className="flex items-center justify-between gap-3 rounded-xl border border-gray-800 px-4 py-3">
                      <span className="truncate text-sm text-gray-200"><bdi>{file.name}</bdi></span>
                      <button type="button" aria-label={t("upload.removeFile")} className="text-xs text-gray-400 hover:text-red-400" onClick={() => setExtraFiles((current) => current.filter((item) => item.url !== file.url))}>
                        {t("upload.removeFile")}
                      </button>
                    </div>
                  ))}
                  {extraFiles.length < 7 && product?.shop.id && (
                    <UploadButton
                      endpoint="productFile"
                      content={fileUploadContent}
                      input={{ shopId: product.shop.id }}
                      onClientUploadComplete={(res) => {
                        const uploaded = res?.[0];
                        const url = uploaded?.ufsUrl || uploaded?.url;
                        if (!url || url === fileUrl || extraFiles.some((item) => item.url === url)) return;
                        setExtraFiles((current) => [...current, { url, name: uploaded?.name || url }]);
                      }}
                      appearance={{
                        button: "bg-gray-700 hover:bg-gray-600 text-white font-medium px-4 py-2 rounded-lg text-sm",
                        allowedContent: "text-gray-500 text-xs mt-2",
                      }}
                    />
                  )}
                </div>
              )}

              <ListingStandards ar={locale.startsWith("ar")} variant="seller" />

              {/* Action Buttons */}
              {/* A product cannot be saved without its file (the API refuses too). */}
              {!deliverableReady && (
                <p id="file-required" role="status" className="text-sm text-amber-300">
                  {hosted ? t("hostedAccess.seller.required") : t("dashboard.product.fileRequired")}
                </p>
              )}
              <div className="flex gap-4">
                <Link
                  href={`/dashboard/shop/${slug}`}
                  className="flex-1 py-3 px-4 bg-[#0a0a0a] hover:bg-gray-900 text-gray-300 font-semibold rounded-xl border border-gray-800 transition-colors duration-200 text-center"
                >
                  {t("dashboard.createShop.cancel")}
                </Link>
                <button
                  type="submit"
                  disabled={saving || !deliverableReady}
                  aria-describedby={!deliverableReady ? "file-required" : undefined}
                  className="flex-1 py-3 px-4 bg-teal-500 hover:bg-teal-400 disabled:bg-teal-500/50 disabled:cursor-not-allowed text-white font-semibold rounded-xl transition-colors duration-200 flex items-center justify-center gap-2"
                >
                  {saving ? (
                    <>
                      <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      {t("dashboard.shop.edit.saving")}
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      {t("dashboard.shop.edit.submit")}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Help Text */}
          <p className="mt-6 text-center text-gray-600 text-sm">
            {t("dashboard.product.edit.helpText")}
          </p>
        </div>
      </main>
    </div>
  );
}
