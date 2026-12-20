import Link from "next/link";
import type { LiveKit } from "@/lib/agents/kit-products";
import type { LivePass } from "@/lib/hosted-agents/pass-listing";
import { kitPriceLabel } from "./kit-state";

/**
 * The buy button for the hosted مجيب pass. It opens the pass's normal
 * product page, where it is bought; the amount is the product record's, as
 * is. When the downloadable Customer Service kit is live too, the kit is
 * offered only as a small secondary link under it, so the page never shows
 * two competing buttons.
 */
export default function HostedPassLink({
  pass,
  kit,
  className,
}: {
  pass: LivePass;
  kit?: LiveKit;
  className: string;
}) {
  const amount = kitPriceLabel(pass);
  return (
    <div className="agents-pass">
      <Link href={pass.url} className={className}>
        ابدأ مع مجيب
        <span className="agents-card-btn-en">
          {" · "}
          <span className="agents-en" lang="en">
            Start with Mujeeb
          </span>
        </span>
        {amount ? (
          <span className="agents-kit-amount">
            {" · "}
            <bdi dir="ltr">{amount}</bdi>
          </span>
        ) : null}
      </Link>
      {kit ? (
        <Link href={kit.url} className="agents-pass-kit">
          أو اشتر الحزمة لتشغيله بنفسك ·{" "}
          <span className="agents-en" lang="en">
            or get the kit to run it yourself
          </span>
        </Link>
      ) : null}
    </div>
  );
}
