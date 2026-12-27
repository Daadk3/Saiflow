import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import AgentsView from "@/components/agents/AgentsView";
import { agentsFont } from "@/components/agents/agents-font";
import { getLiveKits } from "@/lib/agents/kit-listings";
import { getLivePass } from "@/lib/hosted-agents/pass-listing";

// A kit whose product becomes sellable shows up within a minute.
export const revalidate = 60;

const title = "وكلاء SaiFlow الأذكياء";
const description =
  "قريبًا: حزمة جاهزة تلصقها في ChatGPT أو Claude أو Gemini، ويبدأ وكيلك العمل. Coming soon: a ready kit you paste into ChatGPT, Claude or Gemini.";

// While the hosted مجيب pass can be bought, the description stops calling
// every agent a kit to paste into a chatbot.
const passDescription =
  "مجيب يعمل على SaiFlow ويرد على عملائك من معلومات نشاطك. Mujeeb runs on SaiFlow and answers your customers from your business details.";

export async function generateMetadata(): Promise<Metadata> {
  const text = (await getLivePass()) ? passDescription : description;
  return {
    title,
    description: text,
    alternates: { canonical: "/agents" },
    openGraph: {
      title: "وكلاء SaiFlow الأذكياء · SaiFlow AI Agents",
      description: text,
      url: "https://www.saiflow.io/agents",
      siteName: "Saiflow",
      locale: "ar_SA",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: text,
    },
  };
}

export default async function AgentsPage() {
  const locale = (await getLocale()).startsWith("en") ? "en" : "ar";
  // Empty unless a kit product in the founder shop is sellable (fails closed).
  const liveKits = await getLiveKits();
  // Null unless the hosted مجيب pass in the founder shop is sellable (fails closed).
  const livePass = await getLivePass();
  return <AgentsView fontVariableClass={agentsFont.variable} locale={locale} liveKits={liveKits} livePass={livePass} />;
}
