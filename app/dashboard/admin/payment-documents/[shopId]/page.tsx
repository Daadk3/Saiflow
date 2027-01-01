import Link from "next/link";
import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { getTranslations, getLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/app/api/auth/authOptions";
import { isAdminEmail } from "@/lib/admin";
import { formatDate } from "@/lib/formatDate";
import { applicationView, loadApplication } from "@/lib/payment-documents";

export const dynamic = "force-dynamic";

/**
 * One store's payment gateway documents, for the founder admin.
 *
 * Admin-only (the admin layout and this page both check); each "Open" link goes to
 * /api/admin/payment-documents/files/[fileId], which checks the admin again,
 * writes the access log and redirects to a one-minute link. Nothing here
 * emails a file. The access log below is read-only.
 */
export default async function AdminPaymentDocumentsStorePage({ params }: { params: Promise<{ shopId: string }> }) {
  // Checked here as well as in the admin layout: Next.js can render a page
  // without re-running its layout, and this page shows an owner's address,
  // document list and access log.
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) redirect("/login");
  if (!isAdminEmail(session.user.email)) redirect("/dashboard");

  const { shopId } = await params;
  const t = await getTranslations("admin.paymentDocuments");
  const tDocs = await getTranslations("paymentDocuments");
  const locale = await getLocale();

  if (typeof shopId !== "string" || shopId.length === 0 || shopId.length > 64) notFound();
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true, slug: true } });
  if (!shop) notFound();

  const view = applicationView(await loadApplication(shop.id));
  const log = await prisma.paymentDocumentAccessLog.findMany({
    where: { shopId: shop.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, kind: true, actorRole: true, actorEmail: true, createdAt: true },
  });

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white">
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <header className="mb-6">
          <Link href="/dashboard/admin/payment-documents" className="text-sm text-gray-500 hover:text-gray-300">
            ← {t("back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">
            <bdi>{shop.name}</bdi>
          </h1>
          <p className="mt-1 font-mono text-xs text-gray-500" dir="ltr">
            /{shop.slug}
          </p>
          <p className="mt-3 text-sm text-gray-300">
            {t(`statuses.${view.status}`)}
            {view.submittedAt ? ` · ${t("submittedOn", { date: formatDate(view.submittedAt, locale) })}` : ""}
          </p>
        </header>

        {view.status === "SUBMITTED" && (
            <section className="mb-8 rounded-xl border border-gray-800 bg-[#0f0f0f] p-5">
              <h2 className="text-sm font-semibold text-gray-300">{t("files")}</h2>
              {view.files.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">{t("noFiles")}</p>
              ) : (
                <ul className="mt-3 divide-y divide-gray-800">
                  {view.files.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-200">{tDocs(`kinds.${file.kind}`)}</p>
                        <p className="truncate text-xs text-gray-500" dir="auto">
                          <bdi>{file.name}</bdi>
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-sm">
                        <span className="text-xs text-gray-400">{tDocs(`scan.${file.scan}`)}</span>
                        {file.scan === "ready" && (
                          <a
                            href={`/api/admin/payment-documents/files/${encodeURIComponent(file.id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-teal-400 hover:text-teal-300"
                          >
                            {tDocs("open")}
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <dl className="mt-5 space-y-3 text-sm">
                <div>
                  <dt className="text-gray-500">{t("website")}</dt>
                  <dd className="mt-0.5 whitespace-pre-line break-words text-gray-200" dir="auto">
                    {view.websiteOrSocial}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">{t("address")}</dt>
                  <dd className="mt-0.5 whitespace-pre-line break-words text-gray-200" dir="auto">
                    {view.nationalAddress}
                  </dd>
                </div>
              </dl>
            </section>
        )}

        <section className="rounded-xl border border-gray-800 bg-[#0f0f0f] p-5">
          <h2 className="text-sm font-semibold text-gray-300">{t("accessLog")}</h2>
          {log.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">{t("accessEmpty")}</p>
          ) : (
            <table className="mt-3 w-full text-start text-sm">
              <thead className="text-xs text-gray-500">
                <tr>
                  <th scope="col" className="py-2 text-start font-medium">{t("who")}</th>
                  <th scope="col" className="py-2 text-start font-medium">{t("document")}</th>
                  <th scope="col" className="py-2 text-start font-medium">{t("when")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800">
                {log.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 text-gray-300">
                      {entry.actorRole === "ADMIN" ? t("roles.ADMIN") : t("roles.OWNER")}
                      <span className="ms-2 font-mono text-xs text-gray-500" dir="ltr">
                        <bdi>{entry.actorEmail}</bdi>
                      </span>
                    </td>
                    <td className="py-2 text-gray-400">{tDocs(`kinds.${entry.kind}`)}</td>
                    <td className="whitespace-nowrap py-2 font-mono text-xs text-gray-400" dir="ltr">
                      {entry.createdAt.toISOString().replace("T", " ").slice(0, 19)} UTC
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
