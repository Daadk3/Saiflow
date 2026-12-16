"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { formatDate } from "@/lib/formatDate";
import { DashboardSkeleton } from "@/components/ui/DashboardSkeleton";

/**
 * A shop's discount codes: the list, a form to create one, and a switch to
 * turn one off.
 *
 * Display and one form only. The server decides who may see or change the
 * codes (the shop's owner and members; an admin may look), validates every
 * field, and scopes every read and write to this shop.
 */

interface CodeRow {
  id: string;
  code: string;
  percentOff: number;
  productId: string | null;
  productName: string | null;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

interface CodesData {
  canManage: boolean;
  codes: CodeRow[];
  products: { id: string; name: string }[];
}

const FIELD =
  "mt-1 w-full rounded-lg border border-gray-700 bg-[#0a0a0a] px-4 py-2.5 text-white placeholder-gray-500 focus:border-teal-500 focus:outline-none";

type Status = "active" | "off" | "expired" | "usedUp";

function statusOf(row: CodeRow, now: number): Status {
  if (!row.active) return "off";
  if (row.expiresAt !== null && new Date(row.expiresAt).getTime() <= now) return "expired";
  if (row.maxUses !== null && row.usedCount >= row.maxUses) return "usedUp";
  return "active";
}

const STATUS_STYLE: Record<Status, string> = {
  active: "border-teal-500/40 bg-teal-500/10 text-teal-300",
  off: "border-gray-700 bg-gray-800/40 text-gray-400",
  expired: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  usedUp: "border-amber-500/40 bg-amber-500/10 text-amber-300",
};

export default function ShopDiscountCodesPage() {
  const { slug } = useParams<{ slug: string }>();
  const { status } = useSession();
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("discountCodes");

  const [data, setData] = useState<CodesData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [code, setCode] = useState("");
  const [percentOff, setPercentOff] = useState("");
  const [productId, setProductId] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const base = `/api/shops/${encodeURIComponent(slug)}/discount-codes`;

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
      return;
    }
    if (status !== "authenticated") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(base);
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(res.status === 403 ? t("noAccess") : t("loadFailed"));
          return;
        }
        setNow(Date.now());
        setData(body as CodesData);
      } catch {
        if (!cancelled) setLoadError(t("loadFailed"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, router, base, t]);

  function errorText(codeName: string, httpStatus: number): string {
    switch (codeName) {
      case "invalid_code":
        return t("errors.code");
      case "invalid_percent":
        return t("errors.percent");
      case "invalid_product":
        return t("errors.product");
      case "invalid_max_uses":
        return t("errors.maxUses");
      case "invalid_expiry":
        return t("errors.expiry");
      case "code_exists":
        return t("errors.exists");
      case "too_many_codes":
        return t("errors.limit");
      default:
        return httpStatus === 429 ? t("errors.tooMany") : t("errors.generic");
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setCreated(false);
    try {
      const percent = /^\d{1,3}$/.test(percentOff.trim()) ? Number(percentOff.trim()) : Number.NaN;
      const limit = maxUses.trim() === "" ? null : /^\d{1,7}$/.test(maxUses.trim()) ? Number(maxUses.trim()) : Number.NaN;
      // The field is the seller's local date and time; the server stores an instant.
      const expiry = expiresAt === "" ? null : new Date(expiresAt);
      if (expiry !== null && Number.isNaN(expiry.getTime())) {
        setFormError(t("errors.expiry"));
        return;
      }
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          percentOff: percent,
          productId: productId === "" ? null : productId,
          maxUses: limit,
          expiresAt: expiry === null ? null : expiry.toISOString(),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setFormError(errorText(body && typeof body.error === "string" ? body.error : "", res.status));
        return;
      }
      setData((prev) => (prev ? { ...prev, codes: [body.code as CodeRow, ...prev.codes] } : prev));
      setCode("");
      setPercentOff("");
      setProductId("");
      setMaxUses("");
      setExpiresAt("");
      setCreated(true);
    } catch {
      setFormError(t("errors.generic"));
    } finally {
      setSaving(false);
    }
  }

  async function setActive(row: CodeRow, active: boolean) {
    setBusyId(row.id);
    setFormError(null);
    try {
      const res = await fetch(`${base}/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      });
      if (!res.ok) {
        setFormError(errorText("", res.status));
        return;
      }
      setData((prev) =>
        prev ? { ...prev, codes: prev.codes.map((c) => (c.id === row.id ? { ...c, active } : c)) } : prev
      );
    } catch {
      setFormError(t("errors.generic"));
    } finally {
      setBusyId(null);
    }
  }

  const shopHref = `/dashboard/shop/${encodeURIComponent(slug)}`;

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] p-8">
        <div className="mx-auto max-w-3xl rounded-2xl border border-gray-800 bg-[#111111] p-6">
          <p className="text-gray-300">{loadError}</p>
          <Link href={shopHref} className="mt-4 inline-block text-teal-400 hover:text-teal-300">
            {t("backToShop")}
          </Link>
        </div>
      </div>
    );
  }

  if (!data) {
    return <DashboardSkeleton label={t("loading")} variant="list" />;
  }

  return (
    <div className="min-h-screen bg-[#0a0a0a]">
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
        <Link href={shopHref} className="text-sm text-gray-400 hover:text-teal-400">
          {t("backToShop")}
        </Link>
        <h1 className="mt-4 text-3xl font-bold text-white">{t("heading")}</h1>
        <p className="mt-1 text-gray-500">{t("subtitle")}</p>

        {!data.canManage && (
          <p role="note" className="mt-6 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100/90">
            {t("readOnly")}
          </p>
        )}

        {data.canManage && (
          <section className="mt-8 rounded-2xl border border-gray-800 bg-[#111111] p-6">
            <h2 className="text-lg font-semibold text-white">{t("createHeading")}</h2>
            {created && (
              <p role="status" className="mt-2 text-sm text-teal-400">
                {t("created")}
              </p>
            )}
            <form onSubmit={create} noValidate className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm text-gray-300">
                  {t("code")}
                  <input
                    className={`${FIELD} font-mono uppercase`}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    dir="ltr"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={32}
                    placeholder="WELCOME10"
                    required
                  />
                  <span className="mt-1 block text-xs text-gray-500">{t("codeHint")}</span>
                </label>
                <label className="block text-sm text-gray-300">
                  {t("percentOff")}
                  <input
                    className={FIELD}
                    value={percentOff}
                    onChange={(e) => setPercentOff(e.target.value)}
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={2}
                    placeholder="10"
                    required
                  />
                  <span className="mt-1 block text-xs text-gray-500">{t("percentHint")}</span>
                </label>
              </div>
              <label className="block text-sm text-gray-300">
                {t("product")}
                <select className={FIELD} value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">{t("allProducts")}</option>
                  {data.products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm text-gray-300">
                  {t("maxUses")}
                  <input
                    className={FIELD}
                    value={maxUses}
                    onChange={(e) => setMaxUses(e.target.value)}
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={7}
                  />
                  <span className="mt-1 block text-xs text-gray-500">{t("maxUsesHint")}</span>
                </label>
                <label className="block text-sm text-gray-300">
                  {t("expiresAt")}
                  <input
                    type="datetime-local"
                    className={FIELD}
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    dir="ltr"
                  />
                  <span className="mt-1 block text-xs text-gray-500">{t("expiresHint")}</span>
                </label>
              </div>
              <p className="text-sm text-gray-400">{t("feeNote")}</p>
              {formError && (
                <p role="alert" className="text-sm text-amber-400">
                  {formError}
                </p>
              )}
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-500 px-5 py-2.5 font-medium text-white hover:bg-teal-400 disabled:opacity-60"
              >
                {saving ? t("creating") : t("create")}
              </button>
            </form>
          </section>
        )}

        <section className="mt-6 rounded-2xl border border-gray-800 bg-[#111111] p-6">
          <h2 className="text-lg font-semibold text-white">{t("listHeading")}</h2>
          {data.codes.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">{t("empty")}</p>
          ) : (
            <ul className="mt-4 divide-y divide-gray-800">
              {data.codes.map((row) => {
                const state = statusOf(row, now);
                const label =
                  state === "active"
                    ? t("statusActive")
                    : state === "off"
                      ? t("statusOff")
                      : state === "expired"
                        ? t("statusExpired")
                        : t("statusUsedUp");
                return (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <bdi className="font-mono text-base font-semibold text-white" dir="ltr">
                          {row.code}
                        </bdi>
                        <span className="text-teal-300">{t("percentLabel", { percent: row.percentOff })}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLE[state]}`}>{label}</span>
                      </p>
                      <p className="mt-1 text-gray-400">
                        {row.productId === null ? t("onAll") : <bdi>{t("onProduct", { name: row.productName ?? "" })}</bdi>}
                      </p>
                      <p className="mt-1 text-gray-500">
                        {row.maxUses === null
                          ? t("used", { used: row.usedCount })
                          : t("usedOf", { used: row.usedCount, max: row.maxUses })}
                        {" · "}
                        {row.expiresAt === null ? t("noExpiry") : t("expiresOn", { date: formatDate(row.expiresAt, locale) })}
                      </p>
                    </div>
                    {data.canManage && (
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void setActive(row, !row.active)}
                        className="rounded-lg border border-gray-700 px-4 py-2 text-gray-200 hover:border-teal-500/60 hover:text-white disabled:opacity-60"
                      >
                        {row.active ? t("turnOff") : t("turnOn")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
