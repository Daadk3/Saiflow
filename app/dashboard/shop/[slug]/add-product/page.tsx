"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { ListingStandards } from "@/components/ListingStandards";
import { ProductCoverImage } from "@/components/ProductCoverImage";
import { UploadButton } from "@/lib/uploadthing";
import { useUploadContent } from "@/components/upload/useUploadContent";
import { PRODUCT_CATEGORIES, CATEGORY_LABEL_KEYS, type ProductCategory } from "@/lib/categories";
import ListingAssistant from "@/components/ai/ListingAssistant";
import { PriceBreakdown } from "@/components/PriceBreakdown";
import { HostedAccessFields } from "@/components/HostedAccessFields";
import { OutsideSellerNotice } from "@/components/OutsideSellerNotice";
import { ProductListingFields } from "@/components/ProductListingFields";
import { emptyListingForm, listingFormToBody, type ListingFormValue } from "@/lib/product-landing";
import { ProductDescriptionPreview } from "@/components/ProductDescriptionPreview";

export default function AddProductPage() {
  const t = useTranslations();
  const thumbnailUploadContent = useUploadContent("productThumbnail");
  const fileUploadContent = useUploadContent("productFile");
  const locale = useLocale();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [listing, setListing] = useState<ListingFormValue>(emptyListingForm());
  const [category, setCategory] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [extraFiles, setExtraFiles] = useState<{ url: string; name: string }[]>([]);
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string>("");
  // Trust & Safety: seller must certify ownership/legality before every upload
  const [certified, setCertified] = useState(false);
  // What the buyer gets: a scanned file (the default, unchanged) or access
  // to something the seller hosts, such as an AI agent.
  const [deliveryType, setDeliveryType] = useState<"FILE" | "HOSTED_ACCESS">("FILE");
  const [accessUrl, setAccessUrl] = useState("");
  const [accessInstructions, setAccessInstructions] = useState("");
  const [hostedCertified, setHostedCertified] = useState(false);
  const hosted = deliveryType === "HOSTED_ACCESS";
  const deliverableReady = hosted ? accessUrl.trim() !== "" && hostedCertified : Boolean(fileUrl);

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
  const { data: session, status } = useSession();
  // Server-computed in the NextAuth session callback from the same flag the
  // API enforces. When it is false the assistant is not rendered at all, so a
  // disabled feature is invisible rather than a button that always errors.
  const aiAssistantEnabled = session?.user?.aiAssistantEnabled === true;

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
      return;
    }

    if (status === "authenticated" && slug) {
      fetchShop();
    }
  }, [status, slug, router]);

  async function fetchShop() {
    try {
      const res = await fetch(`/api/shops/${slug}`);
      const data = await res.json();
      if (res.ok) {
        setShopId(data.id);
        setShopName(data.name);
      }
    } catch (err) {
      console.error("Error fetching shop:", err);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!shopId) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(hosted
            ? {
                deliveryType: "HOSTED_ACCESS",
                name,
                description,
                price: parseFloat(price),
                category: category || null,
                shopId,
                thumbnailUrl,
                certified,
                accessUrl,
                accessInstructions,
                hostedAccessCertified: hostedCertified,
              }
            : {
                name,
                description,
                price: parseFloat(price),
                category: category || null,
                shopId,
                fileUrl,
                fileUrls: extraFiles.map((file) => file.url),
                thumbnailUrl,
                certified,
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

      router.push(`/dashboard/shop/${slug}`);
    } catch {
      setError(t("dashboard.shop.somethingWrong"));
    } finally {
      setLoading(false);
    }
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
                  shopName: shopName || t("dashboard.shop.edit.shopFallback"),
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
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h1 className="text-2xl font-bold text-white">{t("dashboard.product.add.heading")}</h1>
              <p className="mt-2 text-gray-500">{t("dashboard.product.add.subtitle")}</p>
            </div>

            <OutsideSellerNotice />

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Thumbnail Upload */}
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.thumbnailLabel")}
                </label>
                <p className="text-xs text-gray-500 mb-3">
                  {t("dashboard.product.thumbnailHelp")}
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
                        appears once the shop has resolved. */}
                    {shopId && (
                      <UploadButton
                        endpoint="productThumbnail"
                        content={thumbnailUploadContent}
                        input={{ shopId }}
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

              {/* What the buyer receives */}
              <fieldset>
                <legend className="block text-sm font-medium text-gray-300 mb-2">
                  {t("hostedAccess.seller.typeLabel")}
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["FILE", "HOSTED_ACCESS"] as const).map((type) => (
                    <label
                      key={type}
                      className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                        deliveryType === type ? "border-teal-500 bg-teal-500/10" : "border-gray-800 hover:border-gray-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="deliveryType"
                        value={type}
                        checked={deliveryType === type}
                        onChange={() => setDeliveryType(type)}
                        className="sr-only"
                      />
                      <span className="block text-sm font-semibold text-white">
                        {t(type === "FILE" ? "hostedAccess.seller.typeFile" : "hostedAccess.seller.typeHosted")}
                      </span>
                      <span className="mt-1 block text-xs text-gray-400">
                        {t(type === "FILE" ? "hostedAccess.seller.typeFileHelp" : "hostedAccess.seller.typeHostedHelp")}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {hosted && (
                <HostedAccessFields
                  accessUrl={accessUrl}
                  onAccessUrl={setAccessUrl}
                  instructions={accessInstructions}
                  onInstructions={setAccessInstructions}
                  certified={hostedCertified}
                  onCertified={setHostedCertified}
                />
              )}

              {/* File Upload */}
              {!hosted && (
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  {t("dashboard.product.productFileLabel")} <span className="text-teal-400">*</span>
                </label>
                <p className="text-xs text-gray-500 mb-3">
                  {t("dashboard.product.productFileHelp")}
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
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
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
                      {shopId && (
                        <UploadButton
                          endpoint="productFile"
                          content={fileUploadContent}
                          input={{ shopId }}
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

              {/* Optional AI assistant. Nothing here saves or publishes: it
                  hands values back to this form and the creator submits below
                  through the ordinary workflow. Rendered only when the server
                  says the feature is available for this account. */}
              {aiAssistantEnabled && (
                <ListingAssistant
                  shopId={shopId}
                  title={name}
                  category={category}
                  currentDescription={description}
                  onApplyTitle={setName}
                  onApplyDescription={setDescription}
                  onApplyCategory={(c: ProductCategory) => setCategory(c)}
                  onEvent={(evt, detail) => {
                    // Privacy-respecting analytics: event name and field only,
                    // never creator text.
                    if (typeof window !== "undefined") {
                      window.dispatchEvent(
                        new CustomEvent("saiflow:ai", { detail: { evt, ...detail } })
                      );
                    }
                  }}
                />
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
                  {extraFiles.length < 7 && shopId && (
                    <UploadButton
                      endpoint="productFile"
                      content={fileUploadContent}
                      input={{ shopId }}
                      onClientUploadComplete={(res) => {
                        const uploaded = res?.[0];
                        const url = uploaded?.ufsUrl || uploaded?.url;
                        if (!url || url === fileUrl || extraFiles.some((file) => file.url === url)) return;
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

              {/* Seller certification — required before every upload */}
              <div className="p-4 bg-[#111] border border-white/10 rounded-xl">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={certified}
                    onChange={(e) => setCertified(e.target.checked)}
                    required
                    className="mt-1 h-4 w-4 rounded border-gray-600 bg-[#0a0a0a] text-teal-500 focus:ring-teal-500"
                  />
                  <span className="text-sm text-gray-300 leading-relaxed">
                    {t("moderation.certLabel")}{" "}
                    <a
                      href="/content-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-teal-400 hover:text-teal-300 underline"
                    >
                      {t("moderation.certPolicyLink")}
                    </a>
                  </span>
                </label>
              </div>

              {/* Error Message */}
              {error && (
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl">
                  <p className="text-red-400 text-sm">{error}</p>
                </div>
              )}

              {/* Nothing to review without the file to sell: the button waits
                  until the upload has FINISHED (fileUrl is set only by
                  onClientUploadComplete). The API refuses too. */}
              {!deliverableReady && (
                <p id="file-required" role="status" className="text-sm text-amber-300">
                  {hosted ? t("hostedAccess.seller.required") : t("dashboard.product.fileRequired")}
                </p>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading || !shopId || !certified || !deliverableReady}
                aria-describedby={!deliverableReady ? "file-required" : undefined}
                className="w-full py-3 px-4 bg-teal-500 hover:bg-teal-400 disabled:bg-teal-500/50 disabled:cursor-not-allowed text-white font-semibold rounded-xl transition-colors duration-200 flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    {t("dashboard.product.add.submitting")}
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    {t("dashboard.product.add.submit")}
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Help Text */}
          <p className="mt-6 text-center text-gray-600 text-sm">
            {t.rich("dashboard.product.add.helpText", {
              link: (chunks) => (
                <Link href="/content-policy#listing-standards" target="_blank" className="text-teal-400 hover:text-teal-300 transition-colors">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </div>
      </main>
    </div>
  );
}
