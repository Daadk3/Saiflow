import Link from "next/link";
import { getTranslations, getLocale } from "next-intl/server";
import { getFounderStats } from "@/lib/admin-stats";
import { formatNumber } from "@/lib/formatNumber";
import { formatPrice } from "@/lib/formatPrice";
import { geideaMode, isGeideaConfigured } from "@/lib/payments/geidea/client";
import {
  FOUNDER_TEST_MAX_SAR,
  LIVE_PUBLIC_ALLOWED,
  parseFounderEmails,
  parseLivePaymentsMode,
} from "@/lib/payments/live-mode";
import FirstVisitNote from "@/components/admin/FirstVisitNote";
import MissionMascot from "@/components/admin/MissionMascot";

export const dynamic = "force-dynamic";

/** Rules-based, never AI. Exactly one mission, in strict priority order. */
type MissionKey = "notSellable" | "review" | "pending" | "payments" | "calm";

function pickMission(s: {
  notSellableCount: number;
  notYetReviewed: number;
  pending: number;
  paymentsEnabled: boolean;
}): MissionKey {
  if (s.notSellableCount > 0) return "notSellable";
  if (s.notYetReviewed > 0) return "review";
  if (s.pending > 0) return "pending";
  if (!s.paymentsEnabled) return "payments";
  return "calm";
}

const MISSION_HREF: Record<MissionKey, string> = {
  // The filtered list of exactly these products, not "All".
  notSellable: "/dashboard/admin/products?filter=no_safe_file",
  review: "/dashboard/admin/products?filter=needs_review",
  pending: "/dashboard/moderation",
  payments: "/dashboard/admin/products",
  calm: "/dashboard/admin/products",
};

export default async function FounderDashboardPage() {
  const t = await getTranslations("admin");
  const locale = await getLocale();
  const stats = await getFounderStats();

  // Payments stay disabled while PRE_LAUNCH_MODE is on. We never compute revenue.
  const paymentsEnabled = process.env.PRE_LAUNCH_MODE === "false";

  const mission = pickMission({
    notSellableCount: stats.notSellableCount,
    notYetReviewed: stats.notYetReviewed,
    pending: stats.pending,
    paymentsEnabled,
  });

  const reviewedCount = stats.byStatus.APPROVED - stats.notYetReviewed;
  const reviewTotal = stats.byStatus.APPROVED;
  const reviewPct = reviewTotal > 0 ? Math.round((reviewedCount / reviewTotal) * 100) : 100;

  const n = (v: number) => formatNumber(v, locale);

  // Arabic is cursive: BOTH monospace (equal advance widths) and
  // letter-spacing break glyph joining, rendering words as disconnected
  // letters. Apply the mono/tracked treatment only in Latin locales.
  const isAr = locale.startsWith("ar");
  const eyebrow = isAr
    ? "text-[11px] font-medium text-gray-500"
    : "font-mono text-[11px] uppercase tracking-[0.16em] text-gray-500";
  const pulseQuiet =
    stats.pulse.newUsers === 0 &&
    stats.pulse.newProducts === 0 &&
    stats.pulse.newShops === 0 &&
    stats.pulse.newReports === 0;

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white">
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <header className="mb-8">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-gray-500">{t("subtitle")}</p>
        </header>

        <div className="space-y-5">
          <FirstVisitNote />

          {/* 1 — TODAY'S MISSION */}
          <section
            className={`rounded-2xl border p-6 ${
              mission === "calm"
                ? "border-teal-500/25 bg-teal-500/[0.06]"
                : "border-gray-800 bg-[#111]"
            }`}
          >
            <p className={`${eyebrow} text-gray-500`}>
              {t("mission.eyebrow")}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {mission === "calm" && <MissionMascot mood="happy" size={56} />}
                <h2 className="text-xl font-semibold leading-snug">
                  {mission === "notSellable"
                    ? t("mission.notSellable", { count: n(stats.notSellableCount) })
                    : mission === "review"
                    ? t("mission.review", { count: n(stats.notYetReviewed) })
                    : mission === "pending"
                      ? t("mission.pending", { count: n(stats.pending) })
                      : t(`mission.${mission}`)}
                </h2>
              </div>
              <Link
                href={MISSION_HREF[mission]}
                className="rounded-xl bg-teal-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-400"
              >
                {mission === "calm" ? t("mission.ctaCalm") : t("mission.cta")}
              </Link>
            </div>
          </section>

          {/* 2 — ATTENTION (only when something is broken) */}
          {stats.notSellable.length > 0 && (
            <section className="rounded-2xl border border-red-500/30 bg-red-500/[0.06] p-6">
              <p className={`${eyebrow} text-red-400`}>
                {t("attention.eyebrow")}
              </p>
              <ul className="mt-4 space-y-3">
                {stats.notSellable.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/15 bg-[#150f10] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        <bdi>{p.name}</bdi>
                      </p>
                      <p className="mt-0.5 text-sm text-red-300/80">
                        {/* What is actually wrong, and that buyers can't see it. */}
                        {t(`attention.reason.${p.reason}`)}
                      </p>
                    </div>
                    {/* The admin preview, not the storefront. A product in
                        this list fails the public sellability rule, so its
                        buyer-facing URL would answer 404. */}
                    <Link
                      href={`/dashboard/admin/products/${p.id}/preview`}
                      className="shrink-0 rounded-lg border border-red-500/30 px-3 py-1.5 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10"
                    >
                      {t("attention.view")}
                    </Link>
                  </li>
                ))}
              </ul>
              {stats.notSellableCount > stats.notSellable.length && (
                <Link
                  href="/dashboard/admin/products?filter=no_safe_file"
                  className="mt-3 inline-block text-sm font-medium text-red-300 hover:underline"
                >
                  {t("notSellable.needsReviewLink", { count: n(stats.notSellableCount) })}
                </Link>
              )}
            </section>
          )}

          {/* 3 — MANUAL REVIEW PROGRESS (disappears when complete) */}
          {stats.notYetReviewed > 0 && (
            <section className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <p className={`${eyebrow} text-amber-400`}>
                  {t("review.eyebrow")}
                </p>
                <p className="font-mono text-sm tabular-nums text-gray-400">
                  {n(reviewedCount)} / {n(reviewTotal)}
                </p>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/5">
                <div
                  className="h-full rounded-full bg-amber-400/80"
                  style={{ width: `${reviewPct}%` }}
                />
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p
                  className="text-sm text-gray-400"
                  title={t("review.tooltip")}
                >
                  {t("review.explain", { count: n(stats.notYetReviewed) })}
                </p>
                <Link
                  href="/dashboard/admin/products?filter=needs_review"
                  className="shrink-0 rounded-lg bg-amber-500/90 px-4 py-2 text-sm font-semibold text-[#161007] transition-colors hover:bg-amber-400"
                >
                  {t("review.cta")}
                </Link>
              </div>
            </section>
          )}

          {/* 4 — PLATFORM PULSE */}
          <section className="rounded-xl border border-gray-800/70 bg-[#0f0f0f] px-5 py-4">
            <p className="text-sm text-gray-400">
              <span className={`${eyebrow} text-gray-600`}>
                {t("pulse.eyebrow")}
              </span>
              <span className="mx-2 text-gray-700">·</span>
              {pulseQuiet
                ? t("pulse.quiet")
                : [
                    stats.pulse.newUsers > 0 && t("pulse.users", { count: n(stats.pulse.newUsers) }),
                    stats.pulse.newProducts > 0 && t("pulse.products", { count: n(stats.pulse.newProducts) }),
                    stats.pulse.newShops > 0 && t("pulse.shops", { count: n(stats.pulse.newShops) }),
                    stats.pulse.newReports > 0 && t("pulse.reports", { count: n(stats.pulse.newReports) }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          </section>

          {/* 5 — PLATFORM SNAPSHOT (quiet, colourless) */}
          <section>
            <p className={`mb-3 ${eyebrow} text-gray-600`}>
              {t("snapshot.eyebrow")}
            </p>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["users", stats.users],
                ["creators", stats.creators],
                ["shops", stats.shops],
                ["products", stats.products],
                ["pending", stats.byStatus.PENDING],
                ["approved", stats.byStatus.APPROVED],
                ["rejected", stats.byStatus.REJECTED],
                ["reviewed", reviewedCount],
              ].map(([key, value]) => (
                <div
                  key={key as string}
                  className="rounded-lg border border-gray-800/60 bg-[#0f0f0f] px-3 py-2.5"
                >
                  <dt className="text-[11px] text-gray-500">{t(`snapshot.${key}`)}</dt>
                  <dd className="mt-0.5 font-mono text-lg tabular-nums text-gray-200">
                    {n(value as number)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* 6 — PAYMENTS: the platform's view of the money, from the Order
              snapshots lib/pricing wrote. Real (PRODUCTION) and test are never
              added together; display only, no arithmetic here. */}
          <section className="rounded-xl border border-gray-800/70 bg-[#0f0f0f] px-5 py-4">
            <p className={`${eyebrow} text-gray-600`}>
              {t("payments.eyebrow")}
            </p>
            <p className="mt-2 text-sm text-gray-300">
              {/* As checkout itself sees it (lib/payments/live-mode): pre-launch off
                  and Geidea fully configured, in a stated mode; real cards for the
                  public only once that release is allowed; while pre-launch is on,
                  founder tests only, when switched on. Anything else is "not enabled". */}
              {(() => {
                const configured = isGeideaConfigured();
                const account = geideaMode();
                const liveMode = parseLivePaymentsMode(process.env.LIVE_PAYMENTS_MODE);
                if (paymentsEnabled && configured && account === "test") return t("payments.enabledTest");
                if (paymentsEnabled && configured && account === "production" && LIVE_PUBLIC_ALLOWED && liveMode === "public") {
                  return t("payments.enabledLive");
                }
                if (!paymentsEnabled && configured && account !== null && liveMode === "founder_only") {
                  const count = parseFounderEmails(process.env.FOUNDER_TEST_EMAILS).size;
                  return t(account === "production" ? "payments.founderOnlyLive" : "payments.founderOnlyTest", {
                    max: FOUNDER_TEST_MAX_SAR,
                    count,
                  });
                }
                return t("payments.disabled");
              })()}
            </p>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-4">
              {([
                ["gross", stats.revenue.real.gross],
                ["commission", stats.revenue.real.commission],
                ["net", stats.revenue.real.net],
              ] as const).map(([key, value]) => (
                <div key={key}>
                  <dt className="text-gray-500">{t(`payments.${key}`)}</dt>
                  <dd className="font-mono tabular-nums text-gray-200"><bdi>{formatPrice(Number(value), "SAR", locale)}</bdi></dd>
                </div>
              ))}
              <div>
                <dt className="text-gray-500">{t("payments.realOrders")}</dt>
                <dd className="font-mono tabular-nums text-gray-200">{n(stats.revenue.real.orders)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-gray-600">
              {t("payments.testGross")} <bdi>{formatPrice(Number(stats.revenue.test.gross), "SAR", locale)}</bdi>
              {" · "}
              {t("payments.testOrders")} {n(stats.revenue.test.orders)}
            </p>
            {stats.testOrders > 0 && (
              <p className="mt-3 text-xs text-gray-600">
                {t("payments.testNote", { count: n(stats.testOrders) })}
              </p>
            )}
          </section>

          {/* 7 — QUICK ACTIONS */}
          <nav className="flex flex-wrap gap-2 pt-1">
            <Link
              href="/dashboard/admin/products?filter=needs_review"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.startReview")}
            </Link>
            <Link
              href="/dashboard/admin/products"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.products")}
            </Link>
            <Link
              href="/dashboard/moderation"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.queue")}
            </Link>
            <Link
              href="/dashboard/admin/payouts"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.payouts")}
            </Link>
            <Link
              href="/dashboard/admin/sales"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.sales")}
            </Link>
            <Link
              href="/dashboard/admin/stores"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.stores")}
            </Link>
            <Link
              href="/dashboard/admin/reviews"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.buyerReviews")}
            </Link>
            <Link
              href="/dashboard/admin/agent-waitlist"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.agentWaitlist")}
            </Link>
            <Link
              href="/dashboard/admin/payment-documents"
              className="rounded-lg border border-gray-800 bg-[#111] px-4 py-2 text-sm text-gray-300 transition-colors hover:border-gray-700 hover:text-white"
            >
              {t("actions.paymentDocuments")}
            </Link>
          </nav>
        </div>
      </main>
    </div>
  );
}
