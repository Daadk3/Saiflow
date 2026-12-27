/**
 * Arabic blog articles at /blog/digital-products-platform-saudi and
 * /blog/how-to-sell-digital-product: routes, metadata, JSON-LD, sitemap,
 * relative internal links, and FAQ markup matching the visible FAQ.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARABIC_BLOG_SLUGS,
  articleJsonLd,
  listArabicBlogArticles,
  loadArabicBlogArticle,
  visibleFaqMatchesJsonLd,
} from "@/lib/blog/articles";
import { renderArticleMarkdown, toInternalHref } from "@/lib/blog/markdown";
import { SITE_URL } from "@/lib/site-url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

const slugPage = read("app/blog/[slug]/page.tsx");
const indexPage = read("app/blog/page.tsx");
const sitemap = read("app/sitemap.ts");
const articleView = read("components/blog/ArabicArticle.tsx");

const DIACRITICS = /[\u064B-\u065F\u0670]/;
const ARABIC_COMMA = /\u060C/;

describe("Arabic blog routes", () => {
  test("both slugs are registered and served by the existing blog route", () => {
    assert.deepEqual([...ARABIC_BLOG_SLUGS], [
      "digital-products-platform-saudi",
      "how-to-sell-digital-product",
    ]);
    assert.match(slugPage, /isArabicBlogSlug/);
    assert.match(slugPage, /loadArabicBlogArticle/);
    assert.match(slugPage, /generateStaticParams/);
    for (const slug of ARABIC_BLOG_SLUGS) {
      const article = loadArabicBlogArticle(slug);
      assert.equal(article.path, `/blog/${slug}`);
      assert.equal(article.canonicalUrl, `${SITE_URL}/blog/${slug}`);
    }
  });

  test("the blog index lists both Arabic articles", () => {
    assert.match(indexPage, /listArabicBlogArticles/);
    assert.match(indexPage, /href=\{post\.path\}/);
    const articles = listArabicBlogArticles();
    assert.equal(articles.length, 2);
    assert.equal(articles[0].title, "منصة بيع المنتجات الرقمية في السعودية: سوق أم متجر؟");
    assert.equal(articles[1].title, "كيف أبيع منتجا رقميا؟ دليل عملي خطوة بخطوة | ساي فلو");
  });

  test("each article page is Arabic RTL with a single H1 from front matter", () => {
    assert.match(articleView, /dir="rtl"/);
    assert.match(articleView, /lang=\{article\.language\}/);
    assert.match(articleView, /<h1[\s\S]*\{article\.h1\}/);
    for (const article of listArabicBlogArticles()) {
      assert.equal(article.language, "ar-SA");
      assert.equal((article.html.match(/<h1[\s>]/g) ?? []).length, 0);
      assert.ok(article.bodyMarkdown.startsWith(`# ${article.h1}`));
      assert.match(article.html, /<table>/);
      assert.match(article.html, /blog-table-label/);
      assert.match(article.html, /<blockquote>/);
      assert.match(article.html, /<ul>|<ol>/);
    }
  });
});

describe("Arabic blog metadata", () => {
  test("generateMetadata uses front-matter title and description with a self canonical", () => {
    assert.match(slugPage, /export async function generateMetadata/);
    assert.match(slugPage, /title: article\.title/);
    assert.match(slugPage, /description: article\.description/);
    assert.match(slugPage, /alternates: \{ canonical: article\.canonicalUrl \}/);
    assert.match(slugPage, /openGraph: \{/);
    assert.match(slugPage, /locale: "ar_SA"/);
    assert.doesNotMatch(slugPage, /languages:/);
    assert.doesNotMatch(slugPage, /hreflang/);
  });

  test("front matter supplies the published titles and descriptions", () => {
    const first = loadArabicBlogArticle("digital-products-platform-saudi");
    assert.equal(first.title, "منصة بيع المنتجات الرقمية في السعودية: سوق أم متجر؟");
    assert.equal(
      first.description,
      "دليل عربي لاختيار منصة بيع المنتجات الرقمية في السعودية يوضح الفرق بين السوق والمتجر ومعايير الدفع والتسليم والرسوم وسحب الأرباح."
    );
    const second = loadArabicBlogArticle("how-to-sell-digital-product");
    assert.equal(second.title, "كيف أبيع منتجا رقميا؟ دليل عملي خطوة بخطوة | ساي فلو");
    assert.equal(
      second.description,
      "تعلم كيف تبيع منتجا رقميا خطوة بخطوة من اختيار الفكرة وتجهيز الملف إلى بناء صفحة منتج واضحة والتسعير بالريال والتسليم التلقائي بعد الدفع."
    );
  });
});

describe("Arabic blog JSON-LD", () => {
  test("Article author and publisher are the SaiFlow organization, with no invented date or image", () => {
    for (const article of listArabicBlogArticles()) {
      const data = articleJsonLd(article);
      assert.equal(data["@type"], "Article");
      assert.equal(data.headline, article.h1);
      assert.equal(data.description, article.description);
      assert.equal(data.url, article.canonicalUrl);
      assert.deepEqual(data.author, { "@type": "Organization", name: "SaiFlow", url: SITE_URL });
      assert.deepEqual(data.publisher, { "@type": "Organization", name: "SaiFlow", url: SITE_URL });
      assert.equal("datePublished" in data, false);
      assert.equal("dateModified" in data, false);
      assert.equal("image" in data, false);
    }
    assert.match(articleView, /articleJsonLd\(article\)/);
    assert.match(articleView, /article\.faq/);
    assert.match(articleView, /article\.breadcrumb/);
    assert.match(articleView, /application\/ld\+json/);
  });

  test("FAQPage JSON-LD matches the visible FAQ exactly", () => {
    for (const article of listArabicBlogArticles()) {
      assert.equal(article.faq["@type"], "FAQPage");
      assert.equal(article.faq.url, article.canonicalUrl);
      assert.equal(visibleFaqMatchesJsonLd(article), true);
      for (const item of article.faq.mainEntity) {
        assert.ok(article.bodyMarkdown.includes(item.name), item.name);
        assert.ok(article.bodyMarkdown.includes(item.acceptedAnswer.text), item.acceptedAnswer.text);
      }
    }
  });

  test("BreadcrumbList JSON-LD points at home, blog, and the article", () => {
    for (const article of listArabicBlogArticles()) {
      const crumbs = article.breadcrumb.itemListElement;
      assert.equal(article.breadcrumb["@type"], "BreadcrumbList");
      assert.equal(crumbs.length, 3);
      assert.equal(crumbs[0].item, `${SITE_URL}/`);
      assert.equal(crumbs[1].item, `${SITE_URL}/blog`);
      assert.equal(crumbs[2].item, article.canonicalUrl);
    }
  });
});

describe("Arabic blog links, sitemap, and source text", () => {
  test("saiflow.io links become relative internal links", () => {
    assert.equal(toInternalHref("https://www.saiflow.io/features"), "/features");
    assert.equal(toInternalHref("https://www.saiflow.io/#how-to-sell"), "/#how-to-sell");
    assert.equal(toInternalHref("https://zatca.gov.sa/ar/Pages/default.aspx"), "https://zatca.gov.sa/ar/Pages/default.aspx");
    for (const article of listArabicBlogArticles()) {
      assert.doesNotMatch(article.html, /https:\/\/www\.saiflow\.io/);
      assert.match(article.html, /href="\//);
    }
    const html = renderArticleMarkdown("[مميزات](https://www.saiflow.io/features)");
    assert.match(html, /href="\/features"/);
  });

  test("tables expose header labels so narrow screens can stack each row", () => {
    const html = renderArticleMarkdown("| المعيار | ساي فلو |\n|---|---|\n| الرسوم | عمولة 7% |");
    assert.match(html, /<span class="blog-table-label">المعيار<\/span>/);
    assert.match(html, /<span class="blog-table-value">الرسوم<\/span>/);
    assert.match(html, /<span class="blog-table-label">ساي فلو<\/span>/);
    const css = read("app/globals.css");
    assert.match(css, /\.blog-table-label/);
    assert.match(css, /@media \(max-width: 640px\)/);
  });

  test("sitemap lists both article URLs through the existing static pages", () => {
    assert.match(sitemap, /\$\{BASE\}\/blog\/digital-products-platform-saudi/);
    assert.match(sitemap, /\$\{BASE\}\/blog\/how-to-sell-digital-product/);
  });

  test("article source keeps the supplied wording without added diacritics or Arabic commas", () => {
    for (const slug of ARABIC_BLOG_SLUGS) {
      const markdown = read(`content/blog/${slug}.md`);
      const faq = read(`content/blog/faq-${slug}.json`);
      assert.doesNotMatch(markdown, DIACRITICS);
      assert.doesNotMatch(markdown, ARABIC_COMMA);
      assert.doesNotMatch(faq, DIACRITICS);
      assert.doesNotMatch(faq, ARABIC_COMMA);
    }
  });
});
