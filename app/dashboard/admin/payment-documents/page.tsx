import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { getTranslations, getLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/app/api/auth/authOptions";
import { isAdminEmail } from "@/lib/admin";
import { formatDate } from "@/lib/formatDate";
import {
  ADMIN_LIST_PAGE_SIZE,
  ADMIN_STATUS_FILTERS,
  listStatus,
  parseListPage,
  parseStatusFilter,
  shopWhereForStatus,
  type AdminStatusFilter,
} from "@/lib/payment-documents";

export const dynamic = "force-dynamic";

function href(status: AdminStatusFilter | null, page = 1): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/dashboard/admin/payment-documents?${query}` : "/dashboard/admin/payment-documents";
}

const BADGE: Record<string, string> = {
  SUBMITTED: "border-teal-800 bg-teal-950/40 text-teal-300",
  NO_SAUDI_DOCUMENTS: "border-amber-900 bg-amber-950/30 text-amber-300",
  NOT_STARTED: "border-gray-700 bg-gray-900 text-gray-400",
};

/**
 * Every store and where it stands on payment gateway documents: submitted,
 * no Saudi documents, or not started. Admin-only: the admin layout and this
 * page both check.
 * Read-only: no file is opened, sent or listed with a link here.
 */
export default async function AdminPaymentDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Checked here as well as in the admin layout: Next.js can render a page
  // without re-running its layout, and this page lists every store.
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) redirect("/login");
  if (!isAdminEmail(session.user.email)) redirect("/dashboard");

  const t = await getTranslations("admin.paymentDocuments");
  const tAdmin = await getTranslations("admin");
  const locale = await getLocale();
  const sp = await searchParams;
  const status = parseStatusFilter(Array.isArray(sp.status) ? sp.status[0] : sp.status);
  const page = parseListPage(sp.page);

  const [total, submitted, noSaudi, notStarted, shops] = await Promise.all([
    prisma.shop.count({ where: shopWhereForStatus(status) }),
    prisma.shop.count({ where: shopWhereForStatus("SUBMITTED") }),
    prisma.shop.count({ where: shopWhereForStatus("NO_SAUDI_DOCUMENTS") }),
    prisma.shop.count({ where: shopWhereForStatus("NOT_STARTED") }),
    prisma.shop.findMany({
      where: shopWhereForStatus(status),
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * ADMIN_LIST_PAGE_SIZE,
      take: ADMIN_LIST_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        slug: true,
        paymentDocuments: { select: { status: true, updatedAt: true } },
      },
    }),
  ]);
  const counts: Record<AdminStatusFilter, number> = {
    SUBMITTED: submitted,
    NO_SAUDI_DOCUMENTS: noSaudi,
    NOT_STARTED: notStarted,
  };
  const pages = Math.max(1, Math.ceil(total / ADMIN_LIST_PAGE_SIZE));

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white">
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <header className="mb-6">
          <Link href="/dashboard/admin" className="text-sm text-gray-500 transition-colors hover:text-gray-300">
            ← {tAdmin("title")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-gray-500">{t("subtitle")}</p>
        </header>

        <nav className="mb-4 flex flex-wrap gap-2 text-sm">
          <Link
            href={href(null)}
            className={`rounded-lg border px-3 py-1.5 ${status === null ? "border-teal-700 text-white" : "border-gray-800 text-gray-400 hover:text-white"}`}
          >
            {t("all")}
          </Link>
          {ADMIN_STATUS_FILTERS.map((value) => (
            <Link
              key={value}
              href={href(value)}
              className={`rounded-lg border px-3 py-1.5 ${status === value ? "border-teal-700 text-white" : "border-gray-800 text-gray-400 hover:text-white"}`}
            >
              {t(`statuses.${value}`)} <span className="font-mono text-xs text-gray-500">{counts[value]}</span>
            </Link>
          ))}
        </nav>

        <p className="mb-3 font-mono text-xs text-gray-500">{t("count", { count: total })}</p>

        {shops.length === 0 ? (
          <p className="rounded-xl border border-gray-800 bg-[#0f0f0f] p-6 text-center text-gray-500">{t("empty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-gray-800">
            <table className="w-full text-start text-sm">
              <thead className="bg-[#111] text-xs text-gray-500">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start font-medium">{t("store")}</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">{t("status")}</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">{t("updated")}</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800 bg-[#0f0f0f]">
                {shops.map((shop) => {
                  const value = listStatus(shop.paymentDocuments);
                  return (
                    <tr key={shop.id}>
                      <td className="px-4 py-3 text-gray-200">
                        <bdi>{shop.name}</bdi>
                        <span className="ms-2 font-mono text-xs text-gray-500" dir="ltr">
                          /{shop.slug}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full border px-2.5 py-0.5 text-xs ${BADGE[value]}`}>
                          {t(`statuses.${value}`)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-gray-400">
                        {shop.paymentDocuments ? formatDate(shop.paymentDocuments.updatedAt.toISOString(), locale) : "—"}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {shop.paymentDocuments ? (
                          <Link
                            href={`/dashboard/admin/payment-documents/${encodeURIComponent(shop.id)}`}
                            className="text-teal-400 hover:text-teal-300"
                          >
                            {t("view")}
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 ? (
          <nav className="mt-4 flex items-center justify-between gap-3 text-sm" aria-label={t("pages")}>
            {page > 1 ? (
              <Link href={href(status, page - 1)} className="text-gray-400 hover:text-white">
                {t("newer")}
              </Link>
            ) : (
              <span />
            )}
            <span className="font-mono text-xs text-gray-500">{t("pageOf", { page, pages })}</span>
            {page < pages ? (
              <Link href={href(status, page + 1)} className="text-gray-400 hover:text-white">
                {t("older")}
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </main>
    </div>
  );
}
