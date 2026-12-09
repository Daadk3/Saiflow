import Link from "next/link";
import type { LiveKit } from "@/lib/agents/kit-products";
import { kitPriceLabel } from "./kit-state";

/**
 * The buy link for a kit that is live. It replaces "Notify me" only for an
 * agent the server listed in liveKits, and opens the kit's normal product
 * page, where it is bought. The amount comes from the product record as
 * is; this file writes no price of its own.
 */
export default function AgentKitLink({ kit, className }: { kit: LiveKit; className: string }) {
  const amount = kitPriceLabel(kit);
  return (
    <Link href={kit.url} className={className}>
      اشتر الحزمة
      <span className="agents-card-btn-en">
        {" · "}
        <span className="agents-en" lang="en">
          Get the kit
        </span>
      </span>
      {amount ? (
        <span className="agents-kit-amount">
          {" · "}
          <bdi dir="ltr">{amount}</bdi>
        </span>
      ) : null}
    </Link>
  );
}
