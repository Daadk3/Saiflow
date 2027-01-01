"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatPrice } from "@/lib/formatPrice";
import { MAX_CODE_INPUT_LENGTH, normalizeCode } from "@/lib/discounts/code";
import { DropInCheckout } from "./DropInCheckout";
import { PayPalCheckout } from "./PayPalCheckout";
import { StreamCheckout } from "./StreamCheckout";

/**
 * The paying half of the checkout page: an optional discount code, then the
 * card payment (the embedded card form, or the button to Stream's payment
 * page when Stream is the card provider), then the second payment method
 * when it is offered.
 *
 * NOTHING HERE DECIDES MONEY. "Apply" asks the server what the code would
 * make the price and shows the answer. When the buyer pays, only the code's
 * text is sent; the checkout routes look it up again and compute the amount
 * themselves from the product row. A price shown here is never sent back.
 *
 * The code is locked once the buyer continues to the card form, because
 * from then on a payment session may exist for exactly that amount. It is
 * remembered for this tab and product, so a reload asks for the same
 * session instead of a different one.
 */

interface Applied {
  code: string;
  percentOff: number;
  originalAmount: string;
  discountAmount: string;
  finalAmount: string;
  amountUsd: string | null;
}

interface PayPalOffer {
  clientId: string;
  amountUsd: string;
  amountSar: string;
  sarPerUsd: string;
  sandbox: boolean;
}

const STORAGE_PREFIX = "saiflow.checkout.discount.";

function storage<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}

type CheckResult = { kind: "applied"; applied: Applied } | { kind: "invalid" } | { kind: "limited" };

const AMOUNT = /^\d{1,8}\.\d{2}$/;

async function checkCode(productId: string, code: string): Promise<CheckResult> {
  try {
    const response = await fetch("/api/discount-codes/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId, code }),
    });
    if (response.status === 429) return { kind: "limited" };
    const body = (await response.json().catch(() => null)) as Partial<Applied> | null;
    if (
      !response.ok ||
      body === null ||
      typeof body.code !== "string" ||
      typeof body.percentOff !== "number" ||
      typeof body.originalAmount !== "string" ||
      typeof body.discountAmount !== "string" ||
      typeof body.finalAmount !== "string" ||
      !AMOUNT.test(body.originalAmount) ||
      !AMOUNT.test(body.discountAmount) ||
      !AMOUNT.test(body.finalAmount)
    ) {
      return { kind: "invalid" };
    }
    return {
      kind: "applied",
      applied: {
        code: body.code,
        percentOff: body.percentOff,
        originalAmount: body.originalAmount,
        discountAmount: body.discountAmount,
        finalAmount: body.finalAmount,
        amountUsd: typeof body.amountUsd === "string" ? body.amountUsd : null,
      },
    };
  } catch {
    return { kind: "invalid" };
  }
}

export function CheckoutPayment({
  productId,
  productHref,
  streamCheckout = false,
  scriptUrl,
  currency,
  priceSar,
  paypal,
}: {
  productId: string;
  productHref: string;
  /** True when Stream takes cards on this deployment (lib/payments/provider), decided by the server. */
  streamCheckout?: boolean;
  scriptUrl: string | null;
  currency: string;
  /** The product's SAR price as a two-decimal string, or null when no code can apply. */
  priceSar: string | null;
  paypal: PayPalOffer | null;
}) {
  const t = useTranslations("checkout");
  const locale = useLocale();
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState("");
  const [applied, setApplied] = useState<Applied | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<"invalid" | "limited" | null>(null);
  const [locked, setLocked] = useState(false);
  const storageKey = `${STORAGE_PREFIX}${productId}`;

  // This tab's applied code for this product, checked again with the server
  // before any payment form is offered.
  useEffect(() => {
    let cancelled = false;
    const remembered = priceSar === null ? null : storage(() => window.sessionStorage.getItem(storageKey), null);
    const code = normalizeCode(remembered);
    if (code === null) {
      const shown = window.setTimeout(() => setReady(true), 0);
      return () => window.clearTimeout(shown);
    }
    void checkCode(productId, code).then((result) => {
      if (cancelled) return;
      if (result.kind === "applied") {
        setApplied(result.applied);
      } else if (result.kind === "invalid") {
        storage(() => window.sessionStorage.removeItem(storageKey), undefined);
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [productId, priceSar, storageKey]);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking || locked) return;
    const code = normalizeCode(draft);
    if (code === null) {
      setNotice("invalid");
      return;
    }
    setChecking(true);
    setNotice(null);
    const result = await checkCode(productId, code);
    setChecking(false);
    if (result.kind !== "applied") {
      setNotice(result.kind);
      return;
    }
    storage(() => window.sessionStorage.setItem(storageKey, result.applied.code), undefined);
    setApplied(result.applied);
    setDraft("");
  }

  function remove() {
    if (locked) return;
    storage(() => window.sessionStorage.removeItem(storageKey), undefined);
    setApplied(null);
    setNotice(null);
  }

  if (!ready) {
    return <div className="h-40 animate-pulse rounded-2xl border border-teal-500/20 bg-[#101918]" aria-hidden="true" />;
  }

  const money = (amount: string) => <bdi>{formatPrice(Number(amount), currency, locale)}</bdi>;
  const discountCode = applied?.code ?? null;

  return (
    <>
      {priceSar !== null && (
        <div className="mb-4 rounded-2xl border border-teal-500/25 bg-[#101918] p-5 shadow-lg shadow-black/30">
          {applied === null ? (
            <form onSubmit={apply} noValidate>
              <label htmlFor="checkout-discount-code" className="block text-sm font-medium text-white">
                {t("discountLabel")}
              </label>
              <p id="checkout-discount-hint" className="mt-1 text-sm text-gray-400">
                {locked ? t("discountLocked") : t("discountHint")}
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  id="checkout-discount-code"
                  name="discountCode"
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={MAX_CODE_INPUT_LENGTH}
                  value={draft}
                  disabled={locked}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    if (notice !== null) setNotice(null);
                  }}
                  aria-invalid={notice === "invalid"}
                  aria-describedby={notice !== null ? "checkout-discount-hint checkout-discount-error" : "checkout-discount-hint"}
                  placeholder={t("discountPlaceholder")}
                  className="min-w-0 flex-1 rounded-xl border border-teal-900 bg-[#071311] px-4 py-3 font-mono uppercase text-white placeholder-gray-500 focus:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400/50 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={checking || locked || draft.trim() === ""}
                  className="shrink-0 rounded-xl border border-teal-500/40 px-5 py-3 text-sm font-semibold text-teal-50 transition-colors hover:border-teal-400 hover:bg-teal-500/10 disabled:opacity-60"
                >
                  {checking ? t("discountChecking") : t("discountApply")}
                </button>
              </div>
              {notice !== null && (
                <p id="checkout-discount-error" role="alert" className="mt-2 text-sm text-amber-400">
                  {notice === "limited" ? t("discountTooMany") : t("discountInvalid")}
                </p>
              )}
            </form>
          ) : (
            <div role="status">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-teal-200">
                  {t("discountApplied", { code: applied.code, percent: applied.percentOff })}
                </p>
                {!locked && (
                  <button type="button" onClick={remove} className="text-sm text-gray-400 underline hover:text-white">
                    {t("discountRemove")}
                  </button>
                )}
              </div>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-gray-400">{t("discountPrice")}</dt>
                  <dd className="tabular-nums text-gray-400 line-through">{money(applied.originalAmount)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-gray-400">{t("discountSaving")}</dt>
                  <dd className="tabular-nums text-teal-200">−{money(applied.discountAmount)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-teal-900/70 pt-2">
                  <dt className="font-semibold text-white">{t("discountYouPay")}</dt>
                  <dd className="text-lg font-bold tabular-nums text-teal-50">{money(applied.finalAmount)}</dd>
                </div>
              </dl>
              {locked && <p className="mt-2 text-xs text-gray-500">{t("discountLocked")}</p>}
            </div>
          )}
        </div>
      )}

      {streamCheckout ? (
        <StreamCheckout
          productId={productId}
          productHref={productHref}
          discountCode={discountCode}
          onStarted={() => setLocked(true)}
        />
      ) : (
        <DropInCheckout
          productId={productId}
          productHref={productHref}
          scriptUrl={scriptUrl}
          discountCode={discountCode}
          onStarted={() => setLocked(true)}
        />
      )}
      {paypal !== null && (applied === null || applied.amountUsd !== null) && (
        <PayPalCheckout
          productId={productId}
          clientId={paypal.clientId}
          amountUsd={applied?.amountUsd ?? paypal.amountUsd}
          amountSar={applied?.finalAmount ?? paypal.amountSar}
          sarPerUsd={paypal.sarPerUsd}
          sandbox={paypal.sandbox}
          discountCode={discountCode}
          international={streamCheckout}
        />
      )}
    </>
  );
}
