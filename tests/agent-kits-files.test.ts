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
      assert.match(text, /ChatGPT Projects/);
      assert.match(text, /Claude Projects/);
      assert.match(text, /Gemini Gems/);
      for (const needle of LIMITS[agent.id]) {
        assert.ok(text.includes(needle), `${agent.id} missing ${needle}`);
      }
      for (const banned of ["عايز", "دلوقتي", "إزاي", "بتاع", "سعود"]) {
        assert.equal(text.includes(banned), false, `${agent.id} has ${banned}`);
      }
      // "كده" as its own word. A substring check also matches "يتأكدها".
      assert.equal(/(^|[^\u0600-\u06FF])كده([^\u0600-\u06FF]|$)/.test(text), false, `${agent.id} has كده`);
    }
    const page = readFileSync(resolve(ROOT, "components/agents/AgentsView.tsx"), "utf8");
    assert.equal(/checkout|stripe|Buy now|اشتري الآن/.test(page), false);
  });
});
