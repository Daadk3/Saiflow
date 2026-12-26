import type { Metadata } from "next";
import { findPublicInstance, toPublicView } from "@/lib/hosted-agents/access";
import { AI_DISCLOSURE, UNAVAILABLE_TEXT, greetingFor } from "@/lib/hosted-agents/copy";
import { contactBusinessText } from "@/lib/hosted-agents/chat";
import PublicChat from "@/components/hosted-agents/PublicChat";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Params = { publicSlug: string };

/**
 * The public chat for one owner's hosted مجيب. No login, never indexed.
 * Rendered without the site's chrome (middleware + app/layout), and allowed
 * in an iframe on any site (next.config.ts, /a/:path* only).
 *
 * The page sees only toPublicView(): the business name, whether the
 * assistant can answer, and the owner's handoff contact when it cannot.
 */
export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { publicSlug } = await params;
  const view = toPublicView(await findPublicInstance(publicSlug).catch(() => null));
  const title = view.businessName ? `${view.businessName} · مساعد ذكي` : "مساعد ذكي · AI assistant";
  return {
    title: { absolute: title },
    robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
    referrer: "no-referrer",
    alternates: { canonical: null },
  };
}

export default async function PublicAgentPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { publicSlug } = await params;
  const embed = (await searchParams).embed === "1";
  let instance = null;
  try {
    instance = await findPublicInstance(publicSlug);
  } catch (error) {
    console.error("[hosted-agent] public page lookup failed", (error as Error)?.name ?? "Error");
  }
  const view = toPublicView(instance);
  const pageClass = embed ? "hc-page hc-page-embed" : "hc-page";

  if (view.state === "unavailable" || !instance) {
    const [ar, en] = UNAVAILABLE_TEXT.split("\n\n");
    return (
      <div className={pageClass} dir="rtl" lang="ar">
        <div className="hc-unavailable" role="status">
          <p>{ar}</p>
          <p className="hc-en" lang="en" dir="ltr">
            {en}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <div className="hc-page-inner">
        <PublicChat
          publicSlug={publicSlug}
          businessName={view.businessName}
          greeting={greetingFor(view.businessName, instance.tone)}
          disclosure={AI_DISCLOSURE}
          contactNote={view.state === "contact_business" ? contactBusinessText(view) : null}
        />
      </div>
    </div>
  );
}

