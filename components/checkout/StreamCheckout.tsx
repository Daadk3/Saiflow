"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MAX_BUYER_EMAIL_LENGTH, normalizeBuyerEmail } from "@/lib/checkout/buyer-email";
import { MAX_BUYER_NAME_LENGTH, normalizeBuyerName } from "@/lib/checkout/buyer-name";
import type { StartProblem } from "@/lib/checkout/embedded";
import { runLocked } from "@/lib/checkout/tab-lock";
import { startStreamCheckout, type StreamStartHost } from "@/lib/checkout/stream-start";

/**
 * SaiFlow's checkout when Stream is the card provider: the buyer's name and
 * receipt address, then one button that opens Stream's own payment page.
 *
 * CARD DATA NEVER TOUCHES SAIFLOW. The card is typed on Stream's page, on
 * Stream's origin. This component renders no payment field.
 *
 * Every decision is in lib/checkout/stream-start, tested as behaviour. This
 * component only connects it to the browser and shows what it answered.
 */

/** Per-tab memory of the receipt address and the buyer's name; the same keys the embedded form uses. */
const EMAIL_STORAGE_KEY = "saiflow.checkout.email";
const NAME_STORAGE_KEY = "saiflow.checkout.name";

function storage<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}

function browserLocks(): unknown {
  try {
    return window.navigator.locks;
  } catch {
    return undefined;
  }
}

function browserHost(): StreamStartHost {
  return {
    post: async (url, body) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const parsed: unknown = await response.json().catch(() => null);
      return { ok: response.ok, status: response.status, body: parsed };
    },
    withLock: (name, task) => runLocked(browserLocks(), name, task),
  };
}

type View =
  | { kind: "form" }
  | { kind: "starting" }
  | { kind: "leaving" }
  | { kind: "problem"; problem: StartProblem }
  | { kind: "invalid_discount" };

export function StreamCheckout({
  productId,
  productHref,
  discountCode = null,
  onStarted,
}: {
  productId: string;
  productHref: string;
  /** An applied discount code's text, or null. The server re-checks it and sets the amount. */
  discountCode?: string | null;
  /** Called once the buyer continues to payment: from then on a payment link may exist. */
  onStarted?: () => void;
}) {
  const t = useTranslations("checkout");
  const [ready, setReady] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [nameInvalid, setNameInvalid] = useState(false);
  const [view, setView] = useState<View>({ kind: "form" });

  useEffect(() => {
    const rememberedEmail = storage(() => window.sessionStorage.getItem(EMAIL_STORAGE_KEY), null);
    const rememberedName = storage(() => window.sessionStorage.getItem(NAME_STORAGE_KEY), null);
    const shown = window.setTimeout(() => {
      if (rememberedEmail !== null) setEmailDraft(rememberedEmail);
      if (rememberedName !== null) setNameDraft(rememberedName);
      setReady(true);
    }, 0);
    return () => window.clearTimeout(shown);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.kind === "starting" || view.kind === "leaving") return;
    const email = normalizeBuyerEmail(emailDraft);
    const name = normalizeBuyerName(nameDraft);
    setEmailInvalid(email === null);
    setNameInvalid(name === null);
    if (email === null || name === null) return;
    storage(() => window.sessionStorage.setItem(EMAIL_STORAGE_KEY, email), undefined);
    storage(() => window.sessionStorage.setItem(NAME_STORAGE_KEY, name), undefined);

    setView({ kind: "starting" });
    const outcome = await startStreamCheckout(browserHost(), {
      productId,
      buyerEmail: email,
      buyerName: name,
      discountCode,
    });
    if (outcome.kind === "pay") {
      // From here a payment link exists for exactly this amount.
      onStarted?.();
      setView({ kind: "leaving" });
      window.location.assign(outcome.url);
      return;
    }
    if (outcome.kind === "status") {
      setView({ kind: "leaving" });
      window.location.assign(outcome.path);
      return;
    }
    setView(outcome.kind === "invalid_discount" ? { kind: "invalid_discount" } : { kind: "problem", problem: outcome.problem });
  }

  if (!ready) {
    return <div className="h-40 animate-pulse rounded-2xl border border-teal-500/20 bg-[#101918]" aria-hidden="true" />;
  }

  const busy = view.kind === "starting" || view.kind === "leaving";

  return (
    <form onSubmit={submit} noValidate className="rounded-2xl border border-teal-500/25 bg-[#101918] p-6 shadow-lg shadow-black/30">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="checkout-buyer-name" className="block text-sm font-medium text-white">
            {t("nameLabel")}
          </label>
          <p id="checkout-buyer-name-hint" className="mt-1 text-sm text-gray-400">
            {t("nameHint")}
          </p>
          <input
            id="checkout-buyer-name"
            name="name"
            type="text"
            autoComplete="name"
            required
            disabled={busy}
            maxLength={MAX_BUYER_NAME_LENGTH}
            value={nameDraft}
            onChange={(event) => {
              setNameDraft(event.target.value);
              if (nameInvalid) setNameInvalid(false);
            }}
            aria-invalid={nameInvalid}
            aria-describedby={nameInvalid ? "checkout-buyer-name-hint checkout-buyer-name-error" : "checkout-buyer-name-hint"}
            className="mt-3 w-full rounded-xl border border-teal-900 bg-[#071311] px-4 py-3 text-white placeholder-gray-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400/50 disabled:opacity-60"
          />
          {nameInvalid && (
            <p id="checkout-buyer-name-error" role="alert" className="mt-2 text-sm text-amber-400">
              {t("nameInvalid")}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="checkout-buyer-email" className="block text-sm font-medium text-white">
            {t("emailLabel")}
          </label>
          <p id="checkout-buyer-email-hint" className="mt-1 text-sm text-gray-400">
            {t("emailHint")}
          </p>
          <input
            id="checkout-buyer-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            dir="ltr"
            required
            disabled={busy}
            maxLength={MAX_BUYER_EMAIL_LENGTH}
            value={emailDraft}
            onChange={(event) => {
              setEmailDraft(event.target.value);
              if (emailInvalid) setEmailInvalid(false);
            }}
            aria-invalid={emailInvalid}
            aria-describedby={emailInvalid ? "checkout-buyer-email-hint checkout-buyer-email-error" : "checkout-buyer-email-hint"}
            className="mt-3 w-full rounded-xl border border-teal-900 bg-[#071311] px-4 py-3 text-white placeholder-gray-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400/50 disabled:opacity-60"
            placeholder="name@example.com"
          />
          {emailInvalid && (
            <p id="checkout-buyer-email-error" role="alert" className="mt-2 text-sm text-amber-400">
              {t("emailInvalid")}
            </p>
          )}
        </div>
      </div>

      <p className="mt-4 text-sm text-gray-400">{t("streamNote")}</p>

      {view.kind === "problem" && (
        <div role="alert" className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3">
          <p className="text-sm font-semibold text-amber-200">{t(`${view.problem}Title`)}</p>
          <p className="mt-0.5 text-sm text-amber-100/80">{t(`${view.problem}Body`)}</p>
          <Link href={productHref} className="mt-2 inline-block text-sm text-gray-300 underline hover:text-white">
            {t("backToProduct")}
          </Link>
        </div>
      )}
      {view.kind === "invalid_discount" && (
        <p role="alert" className="mt-4 text-sm text-amber-400">
          {t("discountInvalid")}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        aria-busy={busy}
        className="mt-4 inline-flex w-full items-center justify-center rounded-xl bg-teal-500 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-400 disabled:opacity-60"
      >
        {view.kind === "starting" || view.kind === "leaving"
          ? t("redirecting")
          : view.kind === "problem"
            ? t("tryAgain")
            : t("continueHosted")}
      </button>
    </form>
  );
}
