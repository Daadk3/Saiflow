"use client";

import { useState } from "react";
import CopyLinkButton from "@/components/CopyLinkButton";
import { SETUP_LIMITS, type HostedTone } from "@/lib/hosted-agents/config";
import { greetingFor } from "@/lib/hosted-agents/copy";
import ChatPanel, { type ChatResponse } from "./ChatPanel";

type Setup = {
  businessName: string;
  offer: string;
  details: string;
  tone: HostedTone;
  handoffContact: string;
};

type Initial = {
  messagesUsed: number;
  messagesTotal: number;
  publicSlug: string;
  publicEnabled: boolean;
  publicUrl: string;
  embed: string;
  setup: Setup;
};

const TONES: { value: HostedTone; ar: string; en: string }[] = [
  { value: "saudi_friendly", ar: "عربي سعودي ودود", en: "Saudi friendly Arabic" },
  { value: "formal_ar", ar: "عربي رسمي", en: "Formal Arabic" },
  { value: "english", ar: "إنجليزي", en: "English" },
];

const FIELD_ERRORS: Record<string, string> = {
  businessName: "اسم النشاط",
  offer: "ما تقدمه",
  details: "أوقات العمل والسياسات",
  tone: "أسلوب الرد",
  handoffContact: "وسيلة التواصل",
};

const card = "rounded-xl border border-gray-800 bg-[#0f0f0f] p-5";
const input =
  "mt-1 w-full rounded-lg border border-gray-700 bg-[#0a0a0a] px-3 py-2 text-sm text-gray-100 placeholder:text-gray-600 focus:border-teal-500 focus:outline-none";
const ghostBtn =
  "rounded-lg border border-gray-700 px-3 py-2 text-sm font-medium text-gray-100 transition-colors hover:border-gray-500 disabled:opacity-50";

function isComplete(setup: Setup): boolean {
  return setup.businessName.trim() !== "" && (setup.offer.trim() !== "" || setup.details.trim() !== "");
}

/** Arabic label with its English beside it, small. */
function Label({ ar, en, htmlFor }: { ar: string; en: string; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-sm font-medium text-gray-200">
      {ar} · <span className="text-xs font-normal text-gray-500" lang="en" dir="ltr">{en}</span>
    </label>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  return (
    <span className={`text-xs ${value.length > max ? "text-red-400" : "text-gray-600"}`}>
      <bdi dir="ltr">
        {value.length} / {max}
      </bdi>
    </span>
  );
}

/**
 * The owner's workspace. Every write goes to an owner route that finds the
 * instance from the session, never from anything sent here.
 */
export default function HostedAgentWorkspace({ initial, disclosure }: { initial: Initial; disclosure: string }) {
  const [usage, setUsage] = useState({ used: initial.messagesUsed, total: initial.messagesTotal });
  const [form, setForm] = useState<Setup>(initial.setup);
  const [saved, setSaved] = useState<Setup>(initial.setup);
  const [saveState, setSaveState] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({ kind: "idle" });
  const [link, setLink] = useState({ slug: initial.publicSlug, enabled: initial.publicEnabled, url: initial.publicUrl, embed: initial.embed });
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [chatKey, setChatKey] = useState(0);

  const remaining = Math.max(0, usage.total - usage.used);
  const ready = isComplete(saved);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  function update<K extends keyof Setup>(key: K, value: Setup[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (saveState.kind !== "saving") setSaveState({ kind: "idle" });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaveState({ kind: "saving" });
    try {
      const res = await fetch("/api/hosted-agents/setup", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; fields?: string[] };
      if (!res.ok || !data.ok) {
        const fields = (data.fields ?? []).map((f) => FIELD_ERRORS[f]).filter(Boolean);
        setSaveState({
          kind: "error",
          text: fields.length
            ? `راجع: ${fields.join("، ")} · Check the highlighted limits.`
            : "تعذر الحفظ. حاول مرة أخرى. · Could not save. Please try again.",
        });
        return;
      }
      const clean = {
        ...form,
        businessName: form.businessName.trim(),
        offer: form.offer.trim(),
        details: form.details.trim(),
        handoffContact: form.handoffContact.trim(),
      };
      setForm(clean);
      setSaved(clean);
      setChatKey((k) => k + 1);
      setSaveState({ kind: "saved", text: "تم الحفظ. · Saved." });
    } catch {
      setSaveState({ kind: "error", text: "تعذر الحفظ. حاول مرة أخرى. · Could not save. Please try again." });
    }
  }

  async function changeLink(action: "pause" | "resume" | "regenerate") {
    if (
      action === "regenerate" &&
      !window.confirm("سيتوقف الرابط الحالي فورا، ويجب تحديث الرابط في أي مكان شاركته فيه. متابعة؟\n\nThe current link stops working at once. Continue?")
    ) {
      return;
    }
    setLinkBusy(true);
    setLinkError(null);
    try {
      const res = await fetch("/api/hosted-agents/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; publicSlug?: string; publicEnabled?: boolean };
      if (!res.ok || !data.ok || !data.publicSlug) throw new Error("failed");
      const url = `${new URL(link.url).origin}/a/${encodeURIComponent(data.publicSlug)}`;
      setLink({
        slug: data.publicSlug,
        enabled: Boolean(data.publicEnabled),
        url,
        embed: `<iframe src="${url}?embed=1" width="100%" height="600" style="border:0" loading="lazy"></iframe>`,
      });
    } catch {
      setLinkError("تعذر التغيير. حاول مرة أخرى. · Could not update the link. Please try again.");
    } finally {
      setLinkBusy(false);
    }
  }

  function onChatResponse(response: ChatResponse) {
    if (typeof response.messagesUsed === "number" && typeof response.messagesTotal === "number") {
      setUsage({ used: response.messagesUsed, total: response.messagesTotal });
    }
  }

  return (
    <div className="mt-8 space-y-6">
      {/* Usage, from the database. */}
      <section className={`${card} flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h2 className="text-sm text-gray-400">
            الرسائل المتبقية · <span lang="en" dir="ltr">Messages left</span>
          </h2>
          <p className="mt-1 text-3xl font-bold text-gray-100">
            <bdi dir="ltr">
              {remaining} / {usage.total}
            </bdi>
          </p>
        </div>
        <p className="max-w-md text-sm leading-6 text-gray-400">
          كل رد من مجيب، في التجربة أو مع عملائك، يستخدم رسالة واحدة. شراء الباقة مرة أخرى يضيف ٣٠٠ رسالة.
          <span className="block text-right text-xs text-gray-500" lang="en" dir="ltr">
            Every reply, test or customer, uses one message. Buying the pass again adds 300 more.
          </span>
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Setup */}
        <form onSubmit={save} className={`${card} space-y-4`} noValidate>
          <div>
            <h2 className="text-lg font-semibold text-gray-100">
              معلومات نشاطك · <span className="text-sm font-normal text-gray-500" lang="en" dir="ltr">Your business details</span>
            </h2>
            <p className="mt-1 text-xs leading-5 text-gray-500">
              يرد مجيب من هذه المعلومات فقط، ولا يخترع أسعارا أو سياسات غير مكتوبة هنا. · <span lang="en" dir="ltr">Mujeeb answers only from these details.</span>
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label ar="اسم النشاط" en="Business name" htmlFor="ha-name" />
              <Counter value={form.businessName} max={SETUP_LIMITS.businessName} />
            </div>
            <input
              id="ha-name"
              className={input}
              value={form.businessName}
              maxLength={SETUP_LIMITS.businessName}
              onChange={(e) => update("businessName", e.target.value)}
              dir="auto"
              placeholder="مثال: متجر ورد الرياض"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label ar="ماذا تبيع أو تقدم؟" en="What you sell or offer" htmlFor="ha-offer" />
              <Counter value={form.offer} max={SETUP_LIMITS.offer} />
            </div>
            <textarea
              id="ha-offer"
              className={`${input} min-h-24`}
              value={form.offer}
              maxLength={SETUP_LIMITS.offer}
              onChange={(e) => update("offer", e.target.value)}
              dir="auto"
              placeholder="المنتجات أو الخدمات والأسعار إن أردت أن يذكرها"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label ar="أوقات العمل والسياسات والأسئلة الشائعة" en="Hours, policies and FAQs" htmlFor="ha-details" />
              <Counter value={form.details} max={SETUP_LIMITS.details} />
            </div>
            <textarea
              id="ha-details"
              className={`${input} min-h-40`}
              value={form.details}
              maxLength={SETUP_LIMITS.details}
              onChange={(e) => update("details", e.target.value)}
              dir="auto"
              placeholder="أوقات العمل، التوصيل، الاسترجاع، طرق الدفع، الأسئلة المتكررة…"
            />
          </div>

          <fieldset>
            <legend className="text-sm font-medium text-gray-200">
              أسلوب الرد · <span className="text-xs font-normal text-gray-500" lang="en" dir="ltr">Tone</span>
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {TONES.map((tone) => (
                <label
                  key={tone.value}
                  className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${
                    form.tone === tone.value ? "border-teal-500 text-gray-100" : "border-gray-700 text-gray-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="tone"
                    value={tone.value}
                    checked={form.tone === tone.value}
                    onChange={() => update("tone", tone.value)}
                    className="sr-only"
                  />
                  {tone.ar} · <span className="text-xs text-gray-500" lang="en" dir="ltr">{tone.en}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <div className="flex items-center justify-between">
              <Label ar="تواصل للحالات الصعبة (اختياري)" en="Handoff contact (optional)" htmlFor="ha-handoff" />
              <Counter value={form.handoffContact} max={SETUP_LIMITS.handoffContact} />
            </div>
            <input
              id="ha-handoff"
              className={input}
              value={form.handoffContact}
              maxLength={SETUP_LIMITS.handoffContact}
              onChange={(e) => update("handoffContact", e.target.value)}
              dir="auto"
              placeholder="رقم واتساب أو رابط أو بريد إلكتروني"
            />
            <p className="mt-1 text-xs text-gray-500">
              يظهر لعملائك عندما لا يعرف مجيب الإجابة. · <span lang="en" dir="ltr">Shown to customers when Mujeeb cannot help.</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saveState.kind === "saving" || !dirty}
              className="rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-white hover:bg-teal-400 disabled:opacity-50"
            >
              {saveState.kind === "saving" ? "جار الحفظ…" : "حفظ · Save"}
            </button>
            {saveState.text ? (
              <span role="status" className={`text-sm ${saveState.kind === "error" ? "text-red-400" : "text-teal-400"}`}>
                {saveState.text}
              </span>
            ) : null}
          </div>
        </form>

        {/* Test chat */}
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold text-gray-100">
            جرب مجيب · <span className="text-sm font-normal text-gray-500" lang="en" dir="ltr">Test chat</span>
          </h2>
          <p className="text-xs text-gray-500">
            هكذا يراه عملاؤك. كل رد هنا يستخدم رسالة من باقتك. · <span lang="en" dir="ltr">This is what customers see. Each reply uses one message.</span>
          </p>
          <div className="h-[560px]">
            <ChatPanel
              key={chatKey}
              endpoint="/api/hosted-agents/test-chat"
              businessName={saved.businessName || "نشاطك"}
              subtitle="تجربة · Test"
              greeting={greetingFor(saved.businessName || "نشاطك", saved.tone)}
              disclosure={disclosure}
              onResponse={onChatResponse}
              disabledReason={
                !ready
                  ? "احفظ اسم نشاطك وما تقدمه أو أوقات العمل أولا، ثم جرب. · Save your business name and details first."
                  : remaining === 0
                    ? "انتهت رسائل باقتك. اشتر الباقة مرة أخرى لإضافة ٣٠٠ رسالة. · No messages left. Buy the pass again to add 300."
                    : null
              }
            />
          </div>
        </div>
      </div>

      {/* Public link */}
      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-gray-100">
            رابط المحادثة العام · <span className="text-sm font-normal text-gray-500" lang="en" dir="ltr">Public chat link</span>
          </h2>
          <span
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              link.enabled && ready ? "bg-teal-500/15 text-teal-300" : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {!ready ? "لا يعمل حتى تحفظ معلوماتك · Not live until you save your details" : link.enabled ? "يعمل · Live" : "متوقف مؤقتا · Paused"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-gray-800 bg-[#0a0a0a] px-3 py-2 text-sm text-gray-200" dir="ltr">
            {link.url}
          </code>
          <CopyLinkButton url={link.url} label="نسخ الرابط · Copy" copiedLabel="تم النسخ · Copied" className={ghostBtn} />
          <a href={link.url} target="_blank" rel="noopener noreferrer" className={ghostBtn}>
            فتح · Open
          </a>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" className={ghostBtn} disabled={linkBusy} onClick={() => changeLink(link.enabled ? "pause" : "resume")}>
            {link.enabled ? "إيقاف مؤقت · Pause" : "تشغيل · Resume"}
          </button>
          <button type="button" className={ghostBtn} disabled={linkBusy} onClick={() => changeLink("regenerate")}>
            رابط جديد · New link
          </button>
          {linkError ? (
            <span role="status" className="self-center text-sm text-red-400">
              {linkError}
            </span>
          ) : null}
        </div>
        <p className="text-xs leading-5 text-gray-500">
          الإيقاف يمنع الردود العامة ولا يوقف التجربة هنا. الرابط الجديد يوقف القديم فورا. ·{" "}
          <span lang="en" dir="ltr">Pausing stops public replies, not this test chat. A new link stops the old one at once.</span>
        </p>

        <div>
          <Label ar="ضعه في موقعك" en="Embed on your website" htmlFor="ha-embed" />
          <textarea
            id="ha-embed"
            readOnly
            dir="ltr"
            className={`${input} min-h-20 font-mono text-xs`}
            value={link.embed}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="mt-2">
            <CopyLinkButton url={link.embed} label="نسخ الكود · Copy code" copiedLabel="تم النسخ · Copied" className={ghostBtn} />
          </div>
        </div>
      </section>
    </div>
  );
}
