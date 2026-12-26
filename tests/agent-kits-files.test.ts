/**
 * The eight prompt kits are files in the repo. They are not a listing.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS } from "@/components/agents/agents-data";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const LIMITS: Record<string, string[]> = {
  "customer-service": ["لا تخترع سعرًا", "رقم بطاقة", "رقم هوية", "استرداد المبلغ", "لست جهة طبية", "Do not invent a price", "national ID"],
  "content-writer": ["لا تخترع سعرًا", "رقم بطاقة", "Do not invent a price", "national ID"],
  "social-media": ["لا تخترع سعرًا ولا خصمًا", "رقم بطاقة", "Do not invent a price", "national ID"],
  sales: ["لا تقترح خصمًا", "رقم بطاقة", "استرجاع", "Do not suggest a discount", "national ID"],
  research: ["لا تخترع مصدرًا", "رقم بطاقة", "Do not invent a source", "national ID"],
  "personal-assistant": ["لا تلصق", "رقم بطاقة", "كلمات المرور", "Do not paste passwords", "national ID"],
  appointments: ["لا تحجز", "يرسلها الإنسان", "رقم بطاقة", "does not book", "national ID"],
  bookkeeping: ["لست محاسبًا", "ضريبة القيمة المضافة", "هيئة الزكاة والضريبة والجمارك", "رقم بطاقة", "not an accountant", "ZATCA", "national ID"],
};

describe("the eight kits on disk", () => {
  test("one folder per agent, markdown and docx, and the pages do not sell them", () => {
    assert.equal(AGENTS.length, 8);
    for (const agent of AGENTS) {
      const dir = resolve(ROOT, "kits", agent.id);
      assert.ok(existsSync(resolve(dir, "kit.md")), agent.id);
      const docx = readFileSync(resolve(dir, "kit.docx"));
      assert.equal(docx.subarray(0, 2).toString(), "PK", `${agent.id} docx`);
      const text = readFileSync(resolve(dir, "kit.md"), "utf8");
      assert.match(text, /## تعليمات الوكيل/);
      assert.match(text, /## ورقة النشاط/);
      assert.match(text, /## دليل الإعداد/);
      assert.match(text, /## Agent instructions/);
      assert.match(text, /## Business sheet/);
      assert.match(text, /## Setup guide/);
      // Setup guides name tools, not menus that may move.
      assert.match(text, /ChatGPT أو Claude أو Gemini/);
      assert.match(text, /ChatGPT, Claude, or Gemini/);
      assert.match(text, /التعليمات المخصصة أو إعدادات المشروع في أداتك/);
      assert.match(text, /custom instructions or project settings in your AI tool/);
      for (const menu of ["Custom instructions", "Project knowledge", "Gem manager", "ChatGPT Projects", "Claude Projects", "Gemini Gems"]) {
        assert.equal(text.includes(menu), false, `${agent.id} names the menu ${menu}`);
      }
      // Guardrails in every kit, both languages.
      assert.ok(text.includes("قل بوضوح إنك مساعد ذكاء اصطناعي ولست شخصًا"), `${agent.id} AI disclosure (ar)`);
      assert.ok(text.includes("say clearly that you are an AI assistant, not a person"), `${agent.id} AI disclosure (en)`);
      assert.ok(text.includes("يذهب إلى خدمة الشركة التي تشغّل تلك الأداة"), `${agent.id} paste note (ar)`);
      assert.ok(text.includes("goes to the service of the company that runs that tool"), `${agent.id} paste note (en)`);
      assert.ok(text.includes("لا تلصق أرقام بطاقات، ولا أرقام هوية، ولا كلمات مرور"), `${agent.id} paste note list (ar)`);
      assert.ok(text.includes("Do not paste card numbers, ID numbers, or passwords"), `${agent.id} paste note list (en)`);
      for (const old of ["اردد", "فاردد", "ولا تعده", "تهديدًا بالقضاء", "وقل للزائر أن يسأل", "اقترحه هو لا أنت", "بحثًا بناقص"]) {
        assert.equal(text.includes(old), false, `${agent.id} still has ${old}`);
      }
      for (const needle of LIMITS[agent.id]) {
        assert.ok(text.includes(needle), `${agent.id} missing ${needle}`);
      }
      for (const banned of ["عايز", "دلوقتي", "إزاي", "بتاع", "سعود"]) {
        assert.equal(text.includes(banned), false, `${agent.id} has ${banned}`);
      }
      // "كده" as its own word. A substring check also matches "يتأكدها".
      assert.equal(/(^|[^\u0600-\u06FF])كده([^\u0600-\u06FF]|$)/.test(text), false, `${agent.id} has كده`);
    }
    const cs = readFileSync(resolve(ROOT, "kits/customer-service/kit.md"), "utf8");
    assert.match(cs, /يلصق صاحب النشاط رسالة الزائر في المحادثة، ثم ينسخ الرد ويرسله بنفسه/);
    assert.match(cs, /the owner pastes a visitor’s message into the chat, then copies the reply out and sends it/);
    assert.match(cs, /The assistant does not talk to visitors by itself/);
    const page = readFileSync(resolve(ROOT, "components/agents/AgentsView.tsx"), "utf8");
    assert.equal(/checkout|stripe|Buy now|اشتري الآن/.test(page), false);
  });
});
