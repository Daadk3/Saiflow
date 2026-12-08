import type { Metadata } from "next";
import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/app/api/auth/authOptions";
import { paymentDocumentsOwnerAccess } from "@/lib/payment-documents";
import PaymentDocumentsForm from "./PaymentDocumentsForm";

/**
 * مستندات بوابة الدفع — a store owner's private page.
 *
 * Decided on the server before anything renders, with the same check every
 * API route for this page uses (lib/payment-documents):
 * - signed out → the login page (the dashboard middleware does this too);
 * - anyone who is not this store's OWNER — another store's seller, a member
 *   who is not the owner, the founder admin — gets a plain 404, so the page
 *   does not even confirm the store has one. The admin reviews submissions
 *   at /dashboard/admin/payment-documents.
 *
 * Not linked from any public page, and never indexed.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default async function PaymentDocumentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getServerSession(authOptions);
  const access = await paymentDocumentsOwnerAccess(slug, session?.user?.email);
  if (!access.ok) {
    if (access.status === 401) redirect("/login");
    notFound();
  }
  return <PaymentDocumentsForm slug={slug} shopId={access.shopId} shopName={access.shopName} />;
}
