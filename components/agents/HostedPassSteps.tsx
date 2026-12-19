/**
 * "How it works" for the hosted مجيب pass, on the Customer Service page
 * while the pass can be bought. Present tense: each step exists.
 */
const STEPS = [
  { n: "١", color: "#1FB3B3", title: "اشتر الباقة", body: "دفعة واحدة بدون اشتراك شهري.", en: "Buy the pass: one payment, no monthly subscription." },
  {
    n: "٢",
    color: "#8B5CF6",
    title: "اكتب معلومات نشاطك",
    body: "في لوحة التحكم: ما تقدمه وأوقات العمل والسياسات. ثم جربه بنفسك.",
    en: "Enter your business details in your dashboard, then test it yourself.",
  },
  {
    n: "٣",
    color: "#FB7185",
    title: "شارك الرابط",
    body: "أرسل رابط المحادثة لعملائك أو ضعه في موقعك.",
    en: "Share the chat link with your customers or embed it on your site.",
  },
] as const;

export default function HostedPassSteps({ id = "how-it-works" }: { id?: string }) {
  const titleId = `${id}-title`;
  return (
    <section id={id} className="agents-how" aria-labelledby={titleId}>
      <h2 id={titleId}>
        كيف يعمل مجيب؟{" "}
        <span className="agents-how-en">
          · <span className="agents-en" lang="en">How Mujeeb works</span>
        </span>
      </h2>
      <div className="agents-steps">
        {STEPS.map((step) => (
          <article key={step.n} className="agents-step">
            <div className="agents-step-num" style={{ background: step.color }}>
              {step.n}
            </div>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
            <span className="agents-step-en agents-en" lang="en">
              {step.en}
            </span>
          </article>
        ))}
      </div>
    </section>
  );
}
