"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { useSession } from "next-auth/react";
import BrandLogo from "@/components/BrandLogo";
import { LEGAL, establishmentName } from "@/lib/legal";

export default function Footer() {
  const t = useTranslations();
  const ar = useLocale().startsWith("ar");
  // Start selling: a signed-out visitor signs up first, like every other
  // "start selling" link on the site; a signed-in creator goes to their
  // dashboard. While the session is still loading, signup is the safe guess.
  const { status } = useSession();
  const startSellingHref = status === "authenticated" ? "/dashboard" : "/signup";
  const linkClass =
    "text-gray-400 hover:text-white text-sm font-medium transition-colors";

  // Same store as the homepage seller form: an email on the early-access list.
  const [email, setEmail] = useState("");
  const [newsletterStatus, setNewsletterStatus] = useState<"idle" | "pending" | "ok" | "error">("idle");

  async function handleNewsletterSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNewsletterStatus("pending");
    try {
      const res = await fetch("/api/seller-waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, source: "footer", locale: ar ? "ar" : "en" }),
      });
      if (res.ok) {
        setEmail("");
        setNewsletterStatus("ok");
      } else {
        setNewsletterStatus("error");
      }
    } catch {
      setNewsletterStatus("error");
    }
  }

  return (
    <footer role="contentinfo" aria-label={t('footer.ariaFooter')} className="bg-[#0a0a0a] border-t border-gray-800 px-4 pt-16 pb-48 lg:pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top grid */}
        <div className="grid gap-12 lg:grid-cols-5">
          <div className="lg:col-span-2 space-y-4">
            <BrandLogo />
            <p className="text-gray-400 text-sm leading-relaxed">
              {t('footer.tagline')}
            </p>

            {/* Newsletter */}
            <div className="newsletter-section space-y-3">
              <h3 className="text-sm font-semibold text-white">{t('footer.newsletter')}</h3>
              <form className="flex flex-col sm:flex-row gap-3" onSubmit={handleNewsletterSubmit}>
                <label htmlFor="newsletter-email" className="sr-only">
                  {t('footer.newsletterEmailAria')}
                </label>
                <input
                  id="newsletter-email"
                  name="newsletter-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('footer.emailPlaceholder')}
                  aria-label={t('footer.newsletterEmailAria')}
                  className="w-full rounded-lg border border-gray-800 bg-[#0a0a0a] px-4 py-3 text-sm text-gray-100 placeholder-gray-500 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
                />
                <button
                  type="submit"
                  disabled={newsletterStatus === "pending"}
                  className="inline-flex justify-center rounded-lg bg-teal-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 disabled:opacity-60"
                >
                  {t('footer.subscribe')}
                </button>
              </form>
              {newsletterStatus === "ok" ? (
                <p className="text-xs text-teal-400" role="status">{t('footer.newsletterSaved')}</p>
              ) : newsletterStatus === "error" ? (
                <p className="text-xs text-gray-400" role="status">{t('footer.newsletterError')}</p>
              ) : (
                <p className="text-xs text-gray-400">{t('footer.newsletterDesc')}</p>
              )}
            </div>
          </div>

          {/* Columns */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 lg:col-span-3">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">{t('footer.columnProduct')}</h3>
              <ul className="flex flex-col gap-2">
                <li><Link href="/browse" className={linkClass}>{t('products.allProducts')}</Link></li>
                <li><Link href="/agents" className={linkClass}>{t('nav.agents')}</Link></li>
                <li><Link href="/features" className={linkClass}>{t('nav.features')}</Link></li>
                <li><Link href="/pricing" className={linkClass}>{t('nav.pricing')}</Link></li>
                <li><Link href={startSellingHref} className={linkClass}>{t('nav.startSelling')}</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">{t('footer.columnCompany')}</h3>
              <ul className="flex flex-col gap-2">
                <li><Link href="/about" className={linkClass}>{t('footer.about')}</Link></li>
                <li><Link href="/blog" className={linkClass}>{t('footer.blog')}</Link></li>
                <li><Link href="/contact" className={linkClass}>{t('footer.contact')}</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">{t('footer.columnResources')}</h3>
              <ul className="flex flex-col gap-2">
                <li><Link href="/docs" className={linkClass}>{t('footer.docs')}</Link></li>
                <li><Link href="/blog" className={linkClass}>{t('footer.blog')}</Link></li>
                <li><Link href="/support" className={linkClass}>{t('common.support')}</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">{t('footer.columnLegal')}</h3>
              <ul className="flex flex-col gap-2">
                <li><Link href="/terms" className={linkClass}>{t('footer.terms')}</Link></li>
                <li><Link href="/terms/summary" className={linkClass}>{t('footer.termsSummary')}</Link></li>
                <li><Link href="/privacy" className={linkClass}>{t('footer.privacy')}</Link></li>
                <li><Link href="/refunds" className={linkClass}>{t('footer.refunds')}</Link></li>
                <li><Link href="/content-policy" className={linkClass}>{t('footer.contentPolicy')}</Link></li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom row */}
        <div className="mt-12 flex flex-col sm:flex-row items-center justify-between gap-6 border-t border-gray-800 pt-6">
          <div className="space-y-1 text-center sm:text-start">
            <p className="text-sm text-gray-400">
              {t('footer.copyright')}
            </p>
            {/* Registered-entity disclosure. The KSA e-commerce rules require
                the commercial registration number to be visible on the store
                itself, so it lives in the global footer and therefore appears
                on the homepage and every public store page. Deliberately
                quiet: this is a legal disclosure, not a design element. */}
            <p className="text-xs text-gray-400 leading-relaxed">
              {establishmentName(ar)}
              {" · "}
              {t('footer.commercialRegistration')}:{" "}
              {/* bdi: keep the Latin-digit CR number in logical order inside
                  the RTL line. */}
              <bdi>{LEGAL.crNumber}</bdi>
            </p>
            {/* Saudi Business Center e-commerce authentication. Sits on its own
                line under the registration rather than joining it, because the
                two are separate credentials from separate records and running
                them together reads as one long string in both scripts.

                The separator before the number lives inside the translation:
                English abbreviates ("Authentication No. 0000318712") while
                Arabic takes a colon ("رقم التوثيق: 0000318712"), so a shared
                hard-coded ":" would be wrong in one language or the other.

                Number only. The certificate carries banking details and is
                never published, linked, or stored in this repository, and no
                verification URL is asserted because none was issued. */}
            <p className="text-xs text-gray-400 leading-relaxed">
              {t('footer.authenticatedBy')}
              {" · "}
              {t('footer.authenticationNumber')}{" "}
              <bdi>{LEGAL.sbcAuthNumber}</bdi>
            </p>
          </div>
          {/* Social links intentionally removed until real profiles exist —
              placeholder links to twitter.com etc. read as fake to users and
              payment-provider reviewers. Restore with real URLs when live. */}
        </div>
      </div>
    </footer>
  );
}

