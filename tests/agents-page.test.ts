/**
 * /agents is a static, informational catalog. It follows the approved
 * jet-black mockup, is linked from the header and footer, and its copy
 * only promises what exists: no kit to download yet, no WhatsApp date.
 *
 * Live kits: by default (no liveKits from the server) every card and page
 * renders exactly as the static catalog says, with "Notify me". Only an
 * agent that getLiveKits() returned shows "Available now" and a link to its
 * kit's product page, and that link lives in AgentKitLink, not in the views.
 * No component writes a price: the amount comes from the product record.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENTS,
  filterAgents,
  getAgent,
  mascotAlt,
  normalizeSearch,
} from "@/components/agents/agents-data";
import {
  LIVE_STATUS,
  agentStatus,
  hasLiveKit,
  kitPriceLabel,
  liveKitFor,
} from "@/components/agents/kit-state";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

const MASCOTS = [
  "00-saiflow-plain.png",
  "01-customer-service.png",
  "02-content-writer.png",
  "03-sales.png",
  "04-bookkeeping.png",
  "05-social-media.png",
  "06-appointments.png",
  "07-research.png",
  "08-personal-assistant.png",
];

describe("the agents catalog", () => {
  test("lists the eight approved agents, with Customer Service first and featured", () => {
    assert.equal(AGENTS.length, 8);
    assert.equal(AGENTS[0].id, "customer-service");
    assert.equal(AGENTS[0].featured, true);
    assert.equal(AGENTS[0].image, "/agents/01-customer-service.png");
    assert.equal(AGENTS.filter((agent) => agent.featured).length, 1);
    for (const agent of AGENTS) {
      assert.match(agent.image, /^\/agents\/\d{2}-[\w-]+\.png$/);
      assert.ok(agent.nameAr.length > 0);
      assert.ok(agent.nameEn.length > 0);
      assert.equal(agent.actionEn, "Notify me");
      assert.equal(agent.actionAr, "أبلغني عند الإطلاق");
    }
  });

  test("only Customer Service is coming soon; the other seven stay planned", () => {
    assert.equal(AGENTS[0].statusAr, "الأول");
    assert.equal(AGENTS[0].statusEn, "First");
    for (const agent of AGENTS.slice(1)) {
      assert.equal(agent.statusAr, "ضمن الخطة", agent.id);
      assert.equal(agent.statusEn, "Planned", agent.id);
    }
    for (const file of ["components/agents/AgentsView.tsx", "components/agents/AgentDetail.tsx"]) {
      const source = read(file);
      // Every "متاح قريبًا" pill sits behind status.soon: the featured agent while it is not live.
      const pills = source.match(/<span className="agents-(?:status-soon|pill agents-pill-soon)">متاح قريبًا<\/span>/g) ?? [];
      const gated = source.match(/status\.soon \? <span className="agents-(?:status-soon|pill agents-pill-soon)">متاح قريبًا<\/span> : null/g) ?? [];
      assert.equal(pills.length, 1, file);
      assert.equal(gated.length, 1, file);
      // The hosted pass (Customer Service only) counts as live too: lib/hosted-agents.
      assert.match(source, /const status = agentStatus\(agent, kit \?\? pass \?\? undefined\);/, file);
    }
  });

  test("with no live kit, every status and pill is exactly the catalog's", () => {
    for (const agent of AGENTS) {
      assert.deepEqual(agentStatus(agent, undefined), {
        ar: agent.statusAr,
        en: agent.statusEn,
        live: false,
        soon: agent.featured === true,
      });
    }
  });

  test("ships every mascot used by the page", () => {
    for (const file of MASCOTS) {
      assert.ok(existsSync(resolve(ROOT, "public/agents", file)), file);
    }
  });
});

describe("the agents page matches the approved page, not a checkout", () => {
  const page = read("app/agents/page.tsx");
  const view = read("components/agents/AgentsView.tsx");
  const css = read("components/agents/agents.css");
  const nav = read("components/Navbar.tsx");
  const home = read("app/page.tsx");

  test("the route exists and does not carry the mockup-only banner", () => {
    assert.match(page, /AgentsView/);
    assert.equal(view.includes("Design mockup"), false);
    assert.equal(view.includes("نموذج تصميمي"), false);
    assert.match(view, /وكلاء/);
    assert.match(view, /SaiFlow AI Agents/);
    assert.match(view, /WhatsApp later/);
    assert.match(view, /واتساب لاحقًا/);
    assert.match(view, /ChatGPT · Claude · Gemini/);
    assert.match(view, /00-saiflow-plain\.png/);
  });

  test("the page and the cards are jet black, and the mint ring stays", () => {
    assert.match(css, /--agents-bg:\s*#000000/);
    assert.match(css, /\.agents-card\s*\{[^}]*background:\s*#000000/);
    assert.match(css, /border-color:\s*rgba\(0,\s*255,\s*179,\s*0\.55\)/);
    assert.match(css, /radial-gradient\(rgba\(255,\s*255,\s*255,\s*0\.07\)/);
  });

  test("cards do not sell anything", () => {
    // The views never sell or price anything themselves. A live kit's link
    // and amount are AgentKitLink's job (see "live kits" below).
    assert.equal(/checkout|stripe|price|سعر|هللة/i.test(view), false);
    assert.match(view, /type="button"/);
  });

  test("the page is linked from the desktop and mobile menus and the footer, not the homepage", () => {
    assert.equal(nav.split('href="/agents"').length - 1, 2);
    assert.match(nav, /t\('agents'\)/);
    assert.match(read("components/Footer.tsx"), /href="\/agents"[^>]*>\{t\('nav\.agents'\)\}/);
    assert.equal(home.includes("/agents"), false);
  });

  test("the Agents link is translated in Arabic and English", () => {
    assert.equal(JSON.parse(read("messages/ar.json")).nav.agents, "الوكلاء");
    assert.equal(JSON.parse(read("messages/en.json")).nav.agents, "Agents");
  });

  test("the copy promises no download today and no WhatsApp date", () => {
    const how = read("components/agents/HowItWorks.tsx");
    const data = read("components/agents/agents-data.ts");
    const detail = read("components/agents/AgentDetail.tsx");
    for (const [name, text] of Object.entries({ page, view, how, data, detail })) {
      assert.equal(/Download|حمّل|WhatsApp — soon|coming later|paid upgrade|ترقية مدفوعة|تيليجرام|Telegram/.test(text), false, name);
    }
    assert.match(view, /Coming soon: a ready kit you paste into ChatGPT, Claude or Gemini/);
    assert.match(page, /قريبًا: حزمة جاهزة تلصقها/);
    assert.match(how, /How it will work at launch/);
  });
});

describe("live kits", () => {
  const view = read("components/agents/AgentsView.tsx");
  const detail = read("components/agents/AgentDetail.tsx");
  const how = read("components/agents/HowItWorks.tsx");
  const link = read("components/agents/AgentKitLink.tsx");
  const state = read("components/agents/kit-state.ts");
  const page = read("app/agents/page.tsx");
  const route = read("app/agents/[id]/page.tsx");
  const kit = { url: "/shop/sahab-store/product/agent-kit-sales", price: "PRICE", currency: "CUR" };

  test("the default is no live kit: an empty or missing map changes nothing", () => {
    assert.match(view, /liveKits = \{\},/);
    assert.match(detail, /liveKits = \{\},/);
    assert.match(how, /live = false/);
    for (const map of [undefined, {}]) {
      assert.equal(hasLiveKit(map), false);
      for (const agent of AGENTS) assert.equal(liveKitFor(map, agent.id), undefined, agent.id);
    }
  });

  test("an agent is live only through its own entry in liveKits", () => {
    assert.equal(liveKitFor({ sales: kit }, "sales"), kit);
    assert.equal(liveKitFor({ sales: kit }, "customer-service"), undefined);
    assert.equal(hasLiveKit({ sales: kit }), true);
    // Not one of the eight, an inherited key, or a link off the store: not live.
    assert.equal(hasLiveKit({ "not-an-agent": kit }), false);
    assert.equal(liveKitFor({}, "toString"), undefined);
    assert.equal(liveKitFor({ sales: { ...kit, url: "https://elsewhere.example/x" } }, "sales"), undefined);
    assert.equal(liveKitFor({ sales: { ...kit, url: "//elsewhere.example/x" } }, "sales"), undefined);
    for (const source of [view, detail]) {
      assert.match(source, /const kit = liveKitFor\(liveKits, agent\.id\);/);
    }
  });

  test("a live agent says Available now and loses the coming-soon pill", () => {
    for (const agent of AGENTS) {
      assert.deepEqual(agentStatus(agent, kit), { ar: "متاح الآن", en: "Available now", live: true, soon: false });
    }
    assert.deepEqual(LIVE_STATUS, { ar: "متاح الآن", en: "Available now" });
  });

  test("a live agent gets the buy link instead of Notify me; any other agent keeps Notify me", () => {
    // Card: one branch, the link when live, the form otherwise.
    assert.match(view, /\{kit \? \([\s\S]{0,120}<AgentKitLink kit=\{kit\} className="agents-card-btn" \/>\s*\) : \([\s\S]{0,120}<AgentNotifyForm/);
    assert.match(detail, /\{kit \? \([\s\S]{0,120}<AgentKitLink kit=\{kit\} className="agents-btn agents-btn-mint" \/>\s*\) : \([\s\S]{0,160}<AgentNotifyForm/);
    for (const source of [view, detail]) {
      assert.equal(source.split("<AgentKitLink").length - 1, 1);
      assert.equal(source.split("<AgentNotifyForm").length - 1, 1);
    }
  });

  test("the buy link opens the kit's product page and shows the record's price, if any", () => {
    assert.match(link, /<Link href=\{kit\.url\}/);
    assert.match(link, /اشتر الحزمة/);
    assert.match(link, /Get the kit/);
    assert.match(link, /kitPriceLabel\(kit\)/);
    assert.equal(kitPriceLabel(kit), "PRICE CUR");
    assert.equal(kitPriceLabel({ ...kit, currency: "" }), "PRICE");
    assert.equal(kitPriceLabel({ ...kit, price: "" }), null);
    assert.equal(kitPriceLabel({ ...kit, price: "  " }), null);
    assert.equal(/checkout|stripe|download/i.test(link), false);
  });

  test("no component file writes a price, a currency or a number of its own", () => {
    for (const [name, text] of Object.entries({ link, state })) {
      assert.equal(/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(text), false, `${name} has a digit`);
    }
    const files = {
      view,
      detail,
      how,
      link,
      state,
      page,
      route,
      data: read("components/agents/agents-data.ts"),
    };
    for (const [name, text] of Object.entries(files)) {
      assert.equal(/SAR|ريال|ر\.س|هللة|خصم|\b49\b|٤٩/.test(text) || /discount/i.test(text), false, name);
    }
  });

  test("the pages read live kits from the database, fail closed, and refresh within a minute", () => {
    for (const source of [page, route]) {
      assert.match(source, /import \{ getLiveKits \} from "@\/lib\/agents\/kit-listings";/);
      assert.match(source, /export const revalidate = 60;/);
      assert.match(source, /const liveKits = await getLiveKits\(\);/);
      assert.match(source, /liveKits=\{liveKits\}/);
    }
  });

  test("hero and first step keep today's words unless a kit is live, and then claim no more than that", () => {
    assert.match(view, /const anyLive = hasLiveKit\(liveKits\);/);
    assert.match(view, /\{anyLive \? \(/);
    assert.match(view, /حزم جاهزة تلصقها في/);
    assert.match(view, /Ready kits you paste into ChatGPT, Claude or Gemini\./);
    assert.match(view, /<HowItWorks live=\{anyLive\} \/>/);
    assert.match(detail, /<HowItWorks live=\{hasLiveKit\(liveKits\)\} \/>/);
    assert.match(how, /const step = live && base\.n === "١" \? \{ \.\.\.base, \.\.\.LIVE_FIRST_STEP \} : base;/);
    assert.match(how, /title: "حزمة الوكيل"/);
    for (const text of [view, how]) {
      assert.equal(/all eight|all agents are|كل الوكلاء متاح|جميع الوكلاء/i.test(text), false);
    }
  });

  test("the new Arabic copy has no tashkeel and no Arabic comma", () => {
    const fresh = [
      "متاح الآن",
      "اشتر الحزمة",
      "حزم جاهزة تلصقها في",
      "ويبدأ وكيلك العمل.",
      "حزمة الوكيل",
      "تعليمات جاهزة وورقة لمعلومات نشاطك ودليل إعداد قصير.",
    ];
    const sources = [view, how, link, state].join("\n");
    for (const text of fresh) {
      assert.ok(sources.includes(text), text);
      assert.equal(/[\u064B-\u065F\u0670]/.test(text), false, text);
      assert.equal(text.includes("،"), false, text);
    }
    assert.equal(/[\u064B-\u065F\u0670]/.test(link), false, "AgentKitLink");
    assert.equal(/[\u064B-\u065F\u0670]/.test(state.slice(state.indexOf("LIVE_STATUS ="))), false, "kit-state copy");
  });
});

describe("the filter chips and the search box", () => {
  const ids = (list: { id: string }[]) => list.map((agent) => agent.id);

  test("each chip keeps only its own group", () => {
    assert.equal(filterAgents(AGENTS, "all", "").length, 8);
    assert.deepEqual(ids(filterAgents(AGENTS, "support", "")), ["customer-service"]);
    assert.deepEqual(ids(filterAgents(AGENTS, "sales", "")), ["content-writer", "sales", "social-media"]);
    assert.deepEqual(ids(filterAgents(AGENTS, "finance", "")), ["bookkeeping"]);
    assert.deepEqual(ids(filterAgents(AGENTS, "productivity", "")), [
      "appointments",
      "research",
      "personal-assistant",
    ]);
  });

  test("search matches Arabic without the shadda or with a plain haa", () => {
    assert.equal(normalizeSearch("منسّق"), "منسق");
    assert.deepEqual(ids(filterAgents(AGENTS, "all", "منسق")), ["appointments"]);
    assert.deepEqual(ids(filterAgents(AGENTS, "all", "مساعد المحاسبه")), ["bookkeeping"]);
  });

  test("search matches English names and group names, and combines with a chip", () => {
    assert.deepEqual(ids(filterAgents(AGENTS, "all", "  RESEARCH ")), ["research"]);
    assert.equal(filterAgents(AGENTS, "all", "Sales & Marketing").length, 3);
    assert.deepEqual(ids(filterAgents(AGENTS, "productivity", "sales")), []);
    assert.deepEqual(ids(filterAgents(AGENTS, "all", "no such agent")), []);
  });
});

describe("each agent has its own page", () => {
  const route = read("app/agents/[id]/page.tsx");
  const detail = read("components/agents/AgentDetail.tsx");
  const view = read("components/agents/AgentsView.tsx");

  test("the route is built for the eight agents and nothing else", () => {
    assert.match(route, /generateStaticParams/);
    assert.match(route, /dynamicParams = false/);
    assert.match(route, /notFound\(\)/);
    for (const agent of AGENTS) assert.equal(getAgent(agent.id), agent);
    assert.equal(getAgent("not-an-agent"), undefined);
  });

  test("every card names its own agent on the notify form, and the title still opens the page", () => {
    assert.match(view, /href=\{href\}/);
    assert.match(view, /`\/agents\/\$\{agent\.id\}`/);
    assert.match(view, /<AgentNotifyForm[\s\S]{0,120}agentSlug=\{agent\.id\}/);
    assert.match(view, /locale=\{locale\}/);
    assert.equal(view.split("<AgentNotifyForm").length - 1, 1);
    assert.equal(/checkout|stripe|price|سعر/.test(view), false);
  });

  test("the notify form posts the email, agent and language, and says what the email is for", () => {
    const form = read("components/agents/AgentNotifyForm.tsx");
    assert.match(form, /^"use client";/);
    assert.match(form, /fetch\("\/api\/agent-waitlist"/);
    assert.match(form, /JSON\.stringify\(\{ email, agentSlug, locale \}\)/);
    assert.match(form, /type="email"/);
    assert.match(form, /autoComplete="email"/);
    assert.match(form, /dir="ltr"/);
    assert.match(form, /aria-live="polite"/);
    assert.match(form, /disabled=\{status === "pending"\}/);
    assert.match(form, /نستخدم بريدك فقط لإبلاغك عند الإطلاق/);
    assert.match(form, /We only use your email to tell you at launch\./);
    assert.match(form, /تم! سنراسلك عند الإطلاق/);
    assert.match(form, /Done! We&apos;ll email you at launch/);
    assert.match(form, /تحقق من البريد الإلكتروني/);
    assert.match(form, /محاولات كثيرة، حاول لاحقًا/);
    assert.match(form, /تعذّر الحفظ، حاول مرة أخرى/);
    assert.equal(/checkout|stripe|price|سعر|هللة|ريال|SAR/i.test(form), false);
  });

  test("every agent page carries the notify form for its own slug", () => {
    assert.match(detail, /<AgentNotifyForm[\s\S]{0,160}agentSlug=\{agent\.id\}/);
    assert.equal(detail.split("<AgentNotifyForm").length - 1, 1);
    assert.equal(/agent\.featured \? \([\s\S]{0,80}<AgentNotifyForm/.test(detail), false);
  });

  test("the page repeats the card's facts and stays honest about status", () => {
    assert.match(detail, /agent\.descAr/);
    assert.match(detail, /agent\.descEn/);
    assert.match(detail, /ChatGPT · Claude · Gemini/);
    assert.match(detail, /WhatsApp later/);
    assert.match(detail, /not available yet/);
    assert.match(detail, /متاح قريبًا/);
    assert.equal(/checkout|stripe|price|سعر|هللة|whatsapp\.com|wa\.me/i.test(detail), false);
  });

  test("mascot alt text follows the page language", () => {
    const sales = getAgent("sales")!;
    assert.equal(mascotAlt(sales, "ar"), "رسم مساعد المبيعات");
    assert.equal(mascotAlt(sales, "en"), "Sales agent illustration");
  });
});

describe("the mascots move gently and stop for reduced motion", () => {
  const css = read("components/agents/agents.css");
  const mascot = read("components/agents/Mascot.tsx");

  test("mascots use next/image, not a raw img tag", () => {
    assert.match(mascot, /from "next\/image"/);
    assert.equal(read("components/agents/AgentsView.tsx").includes("<img"), false);
  });

  test("idle, shadow and hover loops exist and animate transform or opacity only", () => {
    for (const name of ["agents-bob", "agents-shadow", "agents-hop"]) {
      const block = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`));
      assert.ok(block, name);
      const props = [...block[1].matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]);
      assert.ok(props.length > 0, name);
      for (const prop of props) assert.ok(prop === "transform" || prop === "opacity", `${name}: ${prop}`);
    }
  });

  test("prefers-reduced-motion turns every loop and the reveal off", () => {
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    assert.match(reduced, /\.agents-mascot-bob/);
    assert.match(reduced, /\.agents-mascot-shadow/);
    assert.match(reduced, /\.agents-mascot-react/);
    assert.match(reduced, /animation: none/);
    assert.match(reduced, /\.agents-reveal[\s\S]*opacity: 1/);
  });
});
