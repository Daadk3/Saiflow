"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { UploadButton } from "@/lib/uploadthing";
import { formatDate } from "@/lib/formatDate";
import { useUploadContent } from "@/components/upload/useUploadContent";

/**
 * The owner's payment gateway documents: one question, then either a short
 * "later" message or the upload form.
 *
 * Display and one form only. The server (app/api/shops/[slug]/payment-documents)
 * decides who may read or save, checks every upload key belongs to this owner
 * and store, and schedules the scan. Files come back as ids and check states,
 * never URLs; "Open" goes through the owner check and a one-minute link.
 */

type Kind = "OWNER_NATIONAL_ID" | "BUSINESS_REGISTRATION" | "IBAN_CERTIFICATE" | "VAT_CERTIFICATE" | "ADDRESS_PROOF";
const KINDS: Kind[] = ["OWNER_NATIONAL_ID", "BUSINESS_REGISTRATION", "IBAN_CERTIFICATE", "VAT_CERTIFICATE", "ADDRESS_PROOF"];
const OPTIONAL = new Set<Kind>(["VAT_CERTIFICATE"]);

type FileView = { id: string; kind: Kind; name: string; scan: "checking" | "ready" | "failed"; uploadedAt: string };
type View = {
  status: "NOT_STARTED" | "NO_SAUDI_DOCUMENTS" | "SUBMITTED";
  hasSaudiDocuments: boolean | null;
  websiteOrSocial: string | null;
  nationalAddress: string | null;
  submittedAt: string | null;
  files: FileView[];
};

const FIELD =
  "mt-1 w-full rounded-lg border border-gray-700 bg-[#0a0a0a] px-4 py-2.5 text-white placeholder-gray-500 focus:border-teal-500 focus:outline-none";
const SECONDARY =
  "rounded-lg border border-gray-800 bg-[#111111] px-5 py-2.5 font-medium text-gray-200 transition-colors hover:border-gray-700";
const PRIMARY =
  "rounded-lg bg-teal-500 px-5 py-2.5 font-medium text-white transition-colors hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-60";

export default function PaymentDocumentsForm({ slug, shopId, shopName }: { slug: string; shopId: string; shopName: string }) {
  const t = useTranslations("paymentDocuments");
  const locale = useLocale();
  const uploadContent = useUploadContent("paymentDocument");
  const api = `/api/shops/${encodeURIComponent(slug)}/payment-documents`;

  const [view, setView] = useState<View | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<"question" | "later" | "form" | "submitted">("question");
  const [website, setWebsite] = useState("");
  const [address, setAddress] = useState("");
  const [uploads, setUploads] = useState<Partial<Record<Kind, { key: string; name: string }>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((next: View) => {
    setView(next);
    setMode(next.status === "SUBMITTED" ? "submitted" : next.status === "NO_SAUDI_DOCUMENTS" ? "later" : "question");
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(api, { cache: "no-store" });
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !body) {
          setLoadError(true);
          return;
        }
        apply(body as View);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, apply]);

  function errorText(res: Response, body: { error?: unknown } | null): string {
    const code = body && typeof body.error === "string" ? body.error : "";
    if (res.status === 429) return t("errors.tooMany");
    if (code === "missing_files") return t("errors.missing");
    if (code === "invalid_website") return t("errors.website");
    if (code === "invalid_address") return t("errors.address");
    if (code === "invalid_files") return t("errors.files");
    if (code === "already_submitted") return t("errors.alreadySubmitted");
    return t("errors.generic");
  }

  async function save(payload: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(api, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errorText(res, body));
        return false;
      }
      apply(body as View);
      setUploads({});
      return true;
    } catch {
      setError(t("errors.generic"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function openForm() {
    setError(null);
    setWebsite(view?.websiteOrSocial ?? "");
    setAddress(view?.nationalAddress ?? "");
    setUploads({});
    setMode("form");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = new Map((view?.files ?? []).filter((f) => f.scan !== "failed").map((f) => [f.kind, f]));
    const missing = KINDS.some((kind) => !OPTIONAL.has(kind) && !uploads[kind] && !saved.has(kind));
    if (missing) {
      setError(t("errors.missing"));
      return;
    }
    const files: Partial<Record<Kind, string>> = {};
    for (const kind of KINDS) {
      const upload = uploads[kind];
      if (upload) files[kind] = upload.key;
    }
    await save({ hasSaudiDocuments: true, websiteOrSocial: website, nationalAddress: address, files });
  }

  const savedByKind = new Map((view?.files ?? []).map((f) => [f.kind, f]));

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white">
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Link href={`/dashboard/shop/${encodeURIComponent(slug)}`} className="text-sm text-gray-500 hover:text-gray-300">
          ← {t("back")}
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{t("title")}</h1>
        <p className="mt-1 text-sm text-gray-400">
          <bdi>{shopName}</bdi>
        </p>
        <p className="mt-3 rounded-lg border border-gray-800 bg-[#111111] px-4 py-3 text-sm text-gray-300">{t("private")}</p>

        {loadError ? (
          <p className="mt-6 rounded-lg border border-red-900/60 bg-red-950/30 p-4 text-sm text-red-300" role="alert">
            {t("loadFailed")}
          </p>
        ) : !view ? (
          <p className="mt-6 text-gray-500">{t("loading")}</p>
        ) : (
          <section className="mt-6 space-y-6">
            {error && (
              <p className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-sm text-red-300" role="alert">
                {error}
              </p>
            )}

            {mode === "question" && (
              <div className="rounded-xl border border-gray-800 bg-[#111111] p-6">
                <p className="text-lg font-medium leading-relaxed">{t("question")}</p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="button" className={PRIMARY} disabled={saving} onClick={openForm}>
                    {t("yes")}
                  </button>
                  <button
                    type="button"
                    className={SECONDARY}
                    disabled={saving}
                    onClick={() => void save({ hasSaudiDocuments: false })}
                  >
                    {t("no")}
                  </button>
                </div>
              </div>
            )}

            {mode === "later" && (
              <div className="rounded-xl border border-gray-800 bg-[#111111] p-6">
                <p className="text-lg font-medium">{t("later")}</p>
                <button type="button" className={`${SECONDARY} mt-5`} onClick={openForm}>
                  {t("changeAnswer")}
                </button>
              </div>
            )}

            {mode === "submitted" && (
              <div className="rounded-xl border border-gray-800 bg-[#111111] p-6">
                <p className="text-lg font-medium">{t("submittedTitle")}</p>
                {view.submittedAt && (
                  <p className="mt-1 text-sm text-gray-400">{t("submittedOn", { date: formatDate(view.submittedAt, locale) })}</p>
                )}
                <ul className="mt-5 divide-y divide-gray-800">
                  {view.files.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-200">{t(`kinds.${file.kind}`)}</p>
                        <p className="truncate text-xs text-gray-500" dir="auto">
                          <bdi>{file.name}</bdi>
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <ScanBadge scan={file.scan} label={t(`scan.${file.scan}`)} />
                        {file.scan === "ready" && (
                          <a
                            href={`${api}/files/${encodeURIComponent(file.id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm text-teal-400 hover:text-teal-300"
                          >
                            {t("open")}
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                <dl className="mt-4 space-y-3 text-sm">
                  <div>
                    <dt className="text-gray-500">{t("websiteLabel")}</dt>
                    <dd className="mt-0.5 whitespace-pre-line break-words text-gray-200" dir="auto">
                      {view.websiteOrSocial}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">{t("addressLabel")}</dt>
                    <dd className="mt-0.5 whitespace-pre-line break-words text-gray-200" dir="auto">
                      {view.nationalAddress}
                    </dd>
                  </div>
                </dl>
                <button type="button" className={`${SECONDARY} mt-6`} onClick={openForm}>
                  {t("update")}
                </button>
              </div>
            )}

            {mode === "form" && (
              <form onSubmit={submit} className="space-y-6 rounded-xl border border-gray-800 bg-[#111111] p-6">
                <p className="rounded-lg border border-amber-900/60 bg-amber-950/20 p-4 text-sm leading-relaxed text-amber-200">
                  {t("feeNote")}
                </p>
                <p className="text-sm text-gray-400">{t("formIntro")}</p>

                <ol className="space-y-5">
                  {KINDS.slice(0, 4).map((kind, index) => (
                    <DocumentField
                      key={kind}
                      index={index + 1}
                      label={t(`kinds.${kind}`)}
                      optional={OPTIONAL.has(kind)}
                      optionalLabel={t("optional")}
                      upload={uploads[kind]}
                      saved={savedByKind.get(kind)}
                      shopId={shopId}
                      content={uploadContent}
                      t={t}
                      onUploaded={(file) => setUploads((prev) => ({ ...prev, [kind]: file }))}
                      onError={() => setError(t("uploadFailed"))}
                    />
                  ))}
                  <li>
                    <label htmlFor="pd-website" className="block text-sm font-medium text-gray-200">
                      5. {t("websiteLabel")}
                    </label>
                    <input
                      id="pd-website"
                      className={FIELD}
                      dir="auto"
                      value={website}
                      maxLength={500}
                      required
                      onChange={(event) => setWebsite(event.target.value)}
                    />
                  </li>
                  <li>
                    <label htmlFor="pd-address" className="block text-sm font-medium text-gray-200">
                      6. {t("addressLabel")}
                    </label>
                    <textarea
                      id="pd-address"
                      className={FIELD}
                      dir="auto"
                      rows={3}
                      value={address}
                      maxLength={300}
                      required
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  </li>
                  <DocumentField
                    index={7}
                    label={t("kinds.ADDRESS_PROOF")}
                    optional={false}
                    optionalLabel={t("optional")}
                    upload={uploads.ADDRESS_PROOF}
                    saved={savedByKind.get("ADDRESS_PROOF")}
                    shopId={shopId}
                    content={uploadContent}
                    t={t}
                    onUploaded={(file) => setUploads((prev) => ({ ...prev, ADDRESS_PROOF: file }))}
                    onError={() => setError(t("uploadFailed"))}
                  />
                </ol>

                <div className="flex flex-wrap gap-3">
                  <button type="submit" className={PRIMARY} disabled={saving}>
                    {saving ? t("saving") : t("submit")}
                  </button>
                  {view.status !== "NOT_STARTED" && (
                    <button type="button" className={SECONDARY} onClick={() => apply(view)}>
                      {t("cancel")}
                    </button>
                  )}
                </div>
              </form>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function ScanBadge({ scan, label }: { scan: FileView["scan"]; label: string }) {
  const tone =
    scan === "ready"
      ? "border-teal-800 bg-teal-950/40 text-teal-300"
      : scan === "failed"
        ? "border-red-900 bg-red-950/40 text-red-300"
        : "border-gray-700 bg-gray-900 text-gray-300";
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs ${tone}`}>{label}</span>;
}

function DocumentField(props: {
  index: number;
  label: string;
  optional: boolean;
  optionalLabel: string;
  upload: { key: string; name: string } | undefined;
  saved: FileView | undefined;
  shopId: string;
  content: ReturnType<typeof useUploadContent>;
  t: ReturnType<typeof useTranslations>;
  onUploaded: (file: { key: string; name: string }) => void;
  onError: () => void;
}) {
  const { index, label, optional, optionalLabel, upload, saved, shopId, content, t, onUploaded, onError } = props;
  return (
    <li>
      <p className="text-sm font-medium text-gray-200">
        {index}. {label}
        {optional && <span className="ms-2 text-xs font-normal text-gray-500">({optionalLabel})</span>}
      </p>
      {upload ? (
        <p className="mt-1 text-xs text-teal-300" dir="auto">
          {t("uploaded", { name: upload.name })}
        </p>
      ) : saved ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
          <ScanBadge scan={saved.scan} label={t(`scan.${saved.scan}`)} />
          <span>{t("keepCurrent")}</span>
        </div>
      ) : null}
      <div className="mt-2 flex justify-start">
        <UploadButton
          endpoint="paymentDocument"
          input={{ shopId }}
          content={content}
          onClientUploadComplete={(res) => {
            const first = res?.[0];
            if (!first) return;
            const key = (first.serverData as { key?: string } | undefined)?.key ?? first.key;
            if (key) onUploaded({ key, name: first.name });
          }}
          onUploadError={() => onError()}
          appearance={{
            button:
              "bg-gray-700 hover:bg-gray-600 text-white font-medium px-4 py-2 rounded-lg transition-colors text-sm ut-uploading:bg-gray-700/50",
            allowedContent: "text-gray-500 text-xs mt-2",
          }}
        />
      </div>
    </li>
  );
}
